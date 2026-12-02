import {
  AccountInfo,
  BrowserAuthError,
  InteractionRequiredAuthError,
  PublicClientApplication,
  type Configuration,
} from "@azure/msal-browser";

export const SHAREPOINT_MSAL_SCOPES = ["User.Read", "Files.ReadWrite"];

const envClientId = (import.meta.env.VITE_AZURE_CLIENT_ID || "").trim();
const envTenantId = (import.meta.env.VITE_AZURE_TENANT_ID || "").trim() || "common";

export function buildMsalConfiguration(
  clientId: string,
  tenantId = "common"
): Configuration {
  const cleanTenant = tenantId.trim() || "common";
  return {
    auth: {
      clientId: clientId.trim(),
      authority: `https://login.microsoftonline.com/${cleanTenant}`,
      redirectUri: typeof window !== "undefined" ? window.location.origin : "",
    },
    cache: {
      cacheLocation: "localStorage",
    },
  };
}

/**
 * Default MSAL instance when VITE_AZURE_CLIENT_ID is configured in environment variables.
 * Uses lazy initialization per clientId/tenantId via getInitializedMsalApp() when edited in UI.
 */
export const msalInstance: PublicClientApplication | null = envClientId
  ? new PublicClientApplication(buildMsalConfiguration(envClientId, envTenantId))
  : null;

let cachedKey = "";
let cachedAppPromise: Promise<PublicClientApplication> | null = null;

export async function getInitializedMsalApp(
  clientIdOverride?: string,
  tenantIdOverride?: string
): Promise<PublicClientApplication> {
  const clientId = (clientIdOverride || envClientId).trim();
  const tenantId = (tenantIdOverride || envTenantId).trim() || "common";
  if (!clientId) {
    throw new Error(
      "Client ID Microsoft Entra ID requis (VITE_AZURE_CLIENT_ID ou paramètres SharePoint)."
    );
  }

  const key = `${clientId}|${tenantId}`;
  if (cachedAppPromise && cachedKey === key) {
    return cachedAppPromise;
  }

  cachedKey = key;
  cachedAppPromise = (async () => {
    const app =
      msalInstance && clientId === envClientId && tenantId === envTenantId
        ? msalInstance
        : new PublicClientApplication(buildMsalConfiguration(clientId, tenantId));
    await app.initialize();
    try {
      const redirectResp = await app.handleRedirectPromise();
      if (redirectResp?.account) {
        app.setActiveAccount(redirectResp.account);
      }
    } catch {
      // Ignore redirect promise errors inside embedded preview frames
    }
    return app;
  })();

  return cachedAppPromise;
}

export async function getActiveMsalAccount(
  clientId?: string,
  tenantId?: string
): Promise<AccountInfo | null> {
  const effectiveClientId = (clientId || envClientId).trim();
  if (!effectiveClientId) return null;
  try {
    const app = await getInitializedMsalApp(effectiveClientId, tenantId);
    const active = app.getActiveAccount();
    if (active) return active;
    const all = app.getAllAccounts();
    if (all.length > 0) {
      app.setActiveAccount(all[0]);
      return all[0];
    }
    return null;
  } catch {
    return null;
  }
}

export async function loginWithMicrosoftPopup(
  clientId?: string,
  tenantId?: string
): Promise<{ account: AccountInfo; accessToken: string }> {
  const app = await getInitializedMsalApp(clientId, tenantId);
  const result = await app.loginPopup({
    scopes: SHAREPOINT_MSAL_SCOPES,
    prompt: "select_account",
  });
  if (result.account) {
    app.setActiveAccount(result.account);
  }
  const account = result.account || app.getAllAccounts()[0];
  if (!account) {
    throw new Error("Aucun compte Microsoft authentifié.");
  }
  return { account, accessToken: result.accessToken };
}

export async function logoutMicrosoftPopup(
  clientId?: string,
  tenantId?: string
): Promise<void> {
  const effectiveClientId = (clientId || envClientId).trim();
  if (!effectiveClientId) return;
  const app = await getInitializedMsalApp(effectiveClientId, tenantId);
  const account = app.getActiveAccount() || app.getAllAccounts()[0];
  if (account) {
    await app.logoutPopup({ account });
  }
}

export async function acquireSharePointAccessToken(
  clientId?: string,
  tenantId?: string
): Promise<string> {
  const app = await getInitializedMsalApp(clientId, tenantId);
  const account = app.getActiveAccount() || app.getAllAccounts()[0] || null;
  if (!account) {
    const loginRes = await loginWithMicrosoftPopup(clientId, tenantId);
    return loginRes.accessToken;
  }

  try {
    const tokenResponse = await app.acquireTokenSilent({
      account,
      scopes: SHAREPOINT_MSAL_SCOPES,
    });
    return tokenResponse.accessToken;
  } catch (err) {
    if (
      err instanceof InteractionRequiredAuthError ||
      err instanceof BrowserAuthError
    ) {
      const interactive = await app.acquireTokenPopup({
        account,
        scopes: SHAREPOINT_MSAL_SCOPES,
      });
      if (interactive.account) {
        app.setActiveAccount(interactive.account);
      }
      return interactive.accessToken;
    }
    throw err;
  }
}
