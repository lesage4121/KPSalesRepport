/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Suspense, lazy } from "react";
import { BrowserRouter, Routes, Route, Navigate, useLocation } from "react-router-dom";
import { AuditProvider } from "./context/AuditContext";
import { LanguageProvider } from "./context/LanguageContext";
import { ThemeProvider } from "./context/ThemeContext";
import { AppLayout } from "./components/layout/AppLayout";
import { ScrollToTop } from "./components/layout/ScrollToTop";
import { PageLoader } from "./components/ui/PageLoader";
import { OnlineApp } from "./pages/OnlineApp";

const Landing = lazy(() =>
  import("./pages/Landing").then((m) => ({ default: m.Landing }))
);
const StationImporterPage = lazy(() =>
  import("./pages/StationImporterPage").then((m) => ({
    default: m.StationImporterPage,
  }))
);
const OnlineImporterPage = lazy(() =>
  import("./pages/OnlineImporterPage").then((m) => ({
    default: m.OnlineImporterPage,
  }))
);
const FlightOperationsPage = lazy(() =>
  import("./pages/FlightOperationsPage").then((m) => ({
    default: m.FlightOperationsPage,
  }))
);
const AuditRegistry = lazy(() =>
  import("./pages/AuditRegistry").then((m) => ({ default: m.AuditRegistry }))
);
const Analytics = lazy(() =>
  import("./pages/Analytics").then((m) => ({ default: m.Analytics }))
);

function AnimatedRoutes() {
  const location = useLocation();

  return (
    <Suspense fallback={<PageLoader variant="fullscreen" />}>
      <div key={location.pathname} className="w-full flex-1 flex flex-col">
        <Routes location={location}>
          <Route path="/" element={<Landing />} />
          <Route path="/import-station" element={<StationImporterPage />} />
          <Route path="/import-online" element={<OnlineApp />} />
          <Route path="/flight-operations" element={<FlightOperationsPage />} />
          <Route path="/audit" element={<AuditRegistry />} />
          <Route path="/analytics" element={<Analytics />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </div>
    </Suspense>
  );
}

export default function App() {
  return (
    <BrowserRouter>
      <ScrollToTop />
      <LanguageProvider>
        <ThemeProvider>
          <AuditProvider>
            <AppLayout>
              <AnimatedRoutes />
            </AppLayout>
          </AuditProvider>
        </ThemeProvider>
      </LanguageProvider>
    </BrowserRouter>
  );
}
