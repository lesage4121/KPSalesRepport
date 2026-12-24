export interface SalesRow {
  currency: string;
  method: string;
  refund: number;
  netFare: number;
  totalAmount: number;
}

export interface TaxItem {
  currency: string;
  code: string;
  amount: number;
}

export interface CurrencyBlock {
  currency: string;
  sales: SalesRow[];
  commission: number;
  refundTotal: number;
  netFareTotal: number;
  amountTotal: number;
  taxes: TaxItem[];
  taxTotal: number;
  accountingTotal: number; 
  netFareHT: number; 
}

export interface ClosureInfo {
  isAutoClosed: boolean;
  time: string;
  date: string;
  operator: string; 
  rawLine: string;
  delays: string[];
}

export interface StationReport {
  id: string;
  stationNumber: string;
  stationName: string; // e.g. "LFWCT"
  cityCode: string; // e.g. "LFW"
  cityName: string; // Lomé
  stationType: "CT" | "AP" | "CC" | "Unknown"; // City, Airport, Call Center, etc.
  dateStr: string; // e.g. "01JUN"
  fullDate: Date; // standard JS Date object calculated
  year: number; // e.g. 2026
  status: string; // e.g. "CLOSED"
  currencyBlocks: CurrencyBlock[];
  closure: ClosureInfo | null;
  rawText: string;
  isEmpty: boolean;
  hasErrors: boolean;
  errorMessages: string[];
}

export interface SalesData {
  date: string;
  station: string;
  officeId: number;
  stationCode: string;
  currency: string;
  et: number;
  visa: number;
  amex: number;
  mastercard: number;
  otherFop: number;
  refund: number;
  netFare: number;
  totalAmount: number;
  totalTax: number;
  totalHt: number;
}

export interface AuditSummary {
  totalSalesCount: number;
  emptyReportsCount: number;
  activeStationsCount: number;
  currenciesList: string[];
  totalSalesByCurrency: Record<string, { 
    refund: number; 
    netFare: number; 
    total: number; 
    commission: number;
    accountingTotal: number;
    netFareHT: number;
  }>;
  paymentMethodDistribution: Record<string, number>;
  totalTaxByCurrency: Record<string, number>;
  commissionsByStation: Record<string, number>; // Station Name -> Total Commission in primary currency or native
  commissionsByDay: Record<string, number>;     // Date -> Total Commission
  errorCount: number;
}

export interface FlightSegment {
  id: string;
  flightNumber: string;
  date: string;
  origin: string;
  destination: string;
  schedDep: string;
  schedArr: string;
  schedDepFormatted: string;
  schedArrFormatted: string;
  actualDep: string;
  actualArr: string;
  actualDepFormatted: string;
  actualArrFormatted: string;
  isKpOperated: boolean; // Numéro à 2 chiffres : opéré directement par KP
  carrierType: "KP_OPERATED" | "CODESHARE";
  hasSystemAdjustment: boolean; // Si une heure réelle a été saisie dans le système
  systemAdjustmentNote: string;
  isSubSegment: boolean;
  segmentIndex: number;
  rawLine: string;
  status: "Opéré par KP" | "Codeshare (Info)";
  wincmd: string;
  ptrgWincmd?: string; // WINCMD("PTRG*/KP22/19NOVLFW/D")
  // Optional metadata extracted from GD* station departure lists
  gdLineNumber?: string;
  gdTerminal?: string;
  gdGate?: string;
  gdFlightStatus?: string;
  gdAircraftType?: string;
  gdPaxBookedRaw?: string;
  gdDownlineStations?: string[];
  arrFromPtrg?: boolean;
  arrIsActualFromPtrg?: boolean;
}

export interface FlightScheduleParseResult {
  date: string;
  segments: FlightSegment[];
  uniqueFlightNumbers: string[];
  uniqueFlightsCount: number;
  kpOperatedSegmentsCount: number;
  codeshareSegmentsCount: number;
  kpUniqueFlightsCount: number;
  codeshareUniqueFlightsCount: number;
  origins: string[];
  destinations: string[];
  rawText: string;
  sourceType?: "VDS" | "GD";
  stationsQueriedCount?: number;
  stationsWithFlightsCount?: number;
}

export interface FlightStatusLeg {
  station: string; // e.g. "LFW", "ACC", "FNA", "BJL"
  status: string; // e.g. "PDC", ""
  eta: string; // e.g. "1325" or ""
  etd: string; // e.g. "1400" or ""
  etaActual?: boolean; // true when ETA/ATA carries '*' marker in PTRG* (e.g. 1029*)
  etdActual?: boolean; // true when ETD/ATD carries '*' marker in PTRG*
  date: string; // e.g. "18NOV" or ""
  dFlag?: string; // e.g. "N"
  tFlag?: string; // e.g. "N"
  aFlag?: string; // e.g. "N"
  rawLine: string;
}

export interface FlightStatusDetail {
  id: string; // e.g. "22|18NOV|LFW"
  queryCommand: string; // e.g. "G*/KP22/18NOVLFW/D"
  airline: string; // e.g. "KP"
  flightNumber: string; // normalized e.g. "22"
  date: string; // e.g. "18NOV"
  origin: string; // e.g. "LFW"
  gate: string; // e.g. "6", "A22"
  etaHeader: string; // e.g. "ORIG" or "1605"
  etdHeader: string; // e.g. "1230"
  headerStatus: string; // e.g. "PDC"
  aircraftType: string; // e.g. "737", "738", "7M8"
  cfg: string; // e.g. "4", "12", "7"
  registration: string; // e.g. "ETBAR"
  seatsRaw: string; // e.g. "16/144"
  businessCapacity: number; // e.g. 16
  economyCapacity: number; // e.g. 144
  totalCapacity: number; // e.g. 160
  boardingTime: string; // raw e.g. "1130"
  boardingTimeFormatted: string; // e.g. "11h30"
  autoOn: string; // e.g. "OFF"
  ckInRule: string; // e.g. "4"
  bagPw: string; // e.g. "PW"
  heldst: string; // e.g. "ON"
  som: string; // e.g. "NN"
  app: string; // e.g. "APP"
  departureStatus: string; // status read from leg matching origin (e.g. "PDC")
  legs: FlightStatusLeg[];
  footerTimestamp?: string;
  rawBlock: string;
  isManualOverride?: boolean;
  isManualOnly?: boolean;
  originalEquipmentSnapshot?: {
    aircraftType: string;
    cfg: string;
    registration: string;
    seatsRaw: string;
    businessCapacity: number;
    economyCapacity: number;
    totalCapacity: number;
  };
}


export interface FlightManifestFile {
  name: string;
  size: number;
  uploadedAt: string;
  content: string;
  linesCount: number;
}

export interface ManifestBagItem {
  tag: string;
  weight: number;
  hasMissingWeight?: boolean; // true if tag is present without weight or with 0 weight
  marker?: string; // e.g. 'P' (Priority/Heavy) or 'V'
  destination: string; // e.g. 'BGF', 'FIH'
  carrier: string; // e.g. 'KP'
  // Optional fields populated when reconciled with Sabre *PNR*BT records
  statuses?: string[];
  isCancelled?: boolean; // BAG STATUS CXLD (supprimé)
  isVolSep?: boolean; // BAG STATUS VOLSEP (vol séparé)
  isPriority?: boolean; // BAG STATUS PRIORITY
  checkinStation?: string; // e.g. 'JNB'
  checkinAgent?: string; // e.g. 'JNB61P'
  checkinTime?: string; // e.g. '01:51'
  checkinDate?: string; // e.g. '25NOV26'
  checkinTimestamp?: number; // numeric sortable key YYYYMMDDHHMM
  fromPnrBt?: boolean;
  isExcessMarked?: boolean;
  excessReason?: string;
}

export interface ManifestAncillaryItem {
  rawHeader: string; // e.g. AE-KP 0071/JNBFIH/BG  BG /HI/4 /0
  route: string; // e.g. JNBFIH
  flightCode: string; // e.g. KP 0071
  serviceType: string; // e.g. BG
  quantity?: number; // e.g. 4
  description: string; // e.g. UPTO50LB 23KG BAGGAGE
  emdNumber?: string; // e.g. 0324400114134
  emdCoupon?: string; // e.g. C01
}

export interface ManifestConnectionFlight {
  direction: "INBOUND" | "OUTBOUND";
  carrier: string; // e.g. KP, ET
  flightNumber: string; // e.g. 34, 0015, 949
  bookingClass: string; // e.g. H, U, Q
  origin?: string; // e.g. LFW, NKC, ADD
  destination?: string; // e.g. BGF (for outbound)
  date: string; // e.g. 11NOV
  timeType: "ETD" | "ETA" | "SKD";
  time: string; // e.g. 1320, 1135
  rawLine: string;
}

export interface ManifestTicketInfo {
  ticketNumber: string; // e.g. 0323997602832
  couponNumber: string; // e.g. C01
  date: string; // e.g. 11NOV
  bookingClass: string; // e.g. H
  route: string; // e.g. NSILFW
  status: string; // e.g. USED
  isPaperTicket?: boolean;
  paperTicketNumber?: string;
}

export interface ManifestInfantInfo {
  lastName: string;
  firstName: string;
  fullNameDisplay: string;
  birthDate?: string; // e.g. 04MAR26, 25NOV24
  ticket?: ManifestTicketInfo; // Billet électronique bébé associé (IFET)
  rawIdentityLine?: string;
  rawTicketLine?: string;
}

export type ManifestBaggageCompliance = "CONFORME" | "COUVERT_EMD" | "ECART_NON_COUVERT";

export interface ManifestPassenger {
  id: string;
  seq: number;
  classSeq: number; // 1-based alphabetical order number within cabinClass (C or Y)
  isTransitMarker: boolean; // '#' after seq (e.g. 33#)
  lastName: string;
  firstName: string;
  partyCode?: string; // e.g. AD3, AE2, AF2
  fullNameDisplay: string;
  bookingClass: string; // e.g. H, Q, C, J, D, Z, I, R
  cabinClass: "C" | "Y"; // Business (C,J,D,Z,I,R) vs Eco (Y)
  destination: string; // Segment destination e.g. LFW, SSG, FIH
  seat: string; // e.g. 16L, 2J, or ""
  fareCode: string; // e.g. F (Full Fare), S
  bagsDeclaredCount: number; // from header (NB = 0, else integer)
  isNoBagDeclared: boolean; // true if NB
  gender: "M" | "F" | "";
  paxType: "ADT" | "CHD" | "INF";
  hasInfant: boolean; // INF / IFET
  infant?: ManifestInfantInfo;
  isChild: boolean; // CHD
  isCodeshare: boolean; // CS
  isWebCheckin: boolean; // WB
  isOffloadedOrNoSeat: boolean; // OFL or no seat + 0 bags status
  editCodes: string[];
  bags: ManifestBagItem[];
  bagsTotalDeclaredLine?: { count: number; weight: number; hasMissingWeight?: boolean };
  totalBagWeight: number;
  baggageDestination: string;
  // Allowance & Deviation audit
  allowedBagsCount: number; // 2 standard, 3 for Web Check-in (WB)
  allowedWeightPerBag: number; // 32 for Business, 24 for Eco (cumulative pooling allowed)
  allowedTotalWeight: number; // 64 (69 WB) for Business, 48 (53 WB) for Eco
  baggageCompliance: ManifestBaggageCompliance;
  baggageDeviations: string[];
  hasMissingBaggageWeight?: boolean;
  missingBaggageWeightDetails?: string[];
  // Ancillaries & EMDs
  ancillaries: ManifestAncillaryItem[];
  emdNumbers: string[];
  // Loyalty
  kpFrequentFlyer?: { number: string; tier?: string }; // FF
  partnerFrequentFlyer?: { carrier: string; number: string }; // FQTV
  // Connections
  inboundFlight?: ManifestConnectionFlight;
  outboundFlight?: ManifestConnectionFlight;
  // PNR & Ticket
  pnr?: string; // 6-char GDS/DCS PNR record locator (e.g. DQRDGP)
  ticket?: ManifestTicketInfo;
  // Class vs Ticket discrepancy & CM sector UG/DG flags
  classDiscrepancy?: "UP" | "DG" | "ETO";
  cmSectorFlags?: ("UG" | "DG")[];
  cmSectorDestinations?: string[];
  upgradeCompliance?: "NONE" | "COUVERT_EMD" | "NON_CONFORME";
  upgradeEmdNumbers?: string[];
  upgradeNonComplianceReason?: string;
  // Other remarks (OTHS, CM)
  othsRemarks: string[];
  cmRemarks: string[];
  rawLines: string[];
}

export interface SavedData {
  id: string;
  date: string;
  filename: string;
  data: SalesData[];
}

export interface CurrencyRate {
  code: string;
  name: string;
  rate: number;
}

export interface ManifestCabinTotals {
  male: number;
  female: number;
  unknown: number;
  child: number;
  infant: number;
  passengersCount: number;
  bagsCount: number;
  totalWeight: number;
}

export interface ManifestFlight {
  id: string;
  commandLine: string; // e.g. G*L69/11NOVNSI#BT/ET/...
  airline: string; // KP
  flightNumber: string; // 69
  date: string; // 11NOV
  origin: string; // NSI (Station de départ)
  primaryDestination: string; // Destination majoritaire des passagers sur ce tronçon
  destinationCounts: { code: string; count: number }[]; // Destinations passagers trouvées
  gate?: string; // e.g. A3, 6, 8
  departureTime: string; // raw 830
  departureTimeFormatted: string; // 08:30
  aircraftType: string; // 738, 737
  configRaw: string; // Composition actuelle du vol (ex: C12Y102 ou Y58 si pure éco)
  configBusiness: number; // Nombre de passagers Business annoncés en entête (C)
  configEconomy: number; // Nombre de passagers Éco annoncés en entête (Y)
  isPureEconomy: boolean; // true quand l'entête indique Yx sans Business (ex: Y58)
  headerEditCodes: string[]; // BT ET IB OB
  footerTimestamp?: string; // HDQ.HDQ8HEA 1123 12-NOV-2026 1CC450
  extractedYear: string; // e.g. 26 from 12-NOV-2026
  passengers: ManifestPassenger[];
  businessPassengers: ManifestPassenger[];
  economyPassengers: ManifestPassenger[];
  businessTotals: ManifestCabinTotals;
  economyTotals: ManifestCabinTotals;
  grandTotals: ManifestCabinTotals;
  transitPassengersCount: number;
  emdCount: number;
  ancillariesCount: number;
  baggageUncoveredDeviationsCount: number;
  baggageCoveredDeviationsCount: number;
  baggageMissingWeightCount?: number;
  ffCount: number;
  fqtvCount: number;
  codeshareCount: number;
  etoCount: number;
  webCheckinCount?: number;
  upgradeUncoveredCount?: number;
  upgradeCoveredEmdCount?: number;
}

export interface TransportedPassengerReport {
  totalPassengers: number;
  rawPassengersCount: number;
  deduplicatedCount: number;
  economy: number;
  business: number;
  male: number;
  female: number;
  child: number;
  infant: number;
  unknownGender: number;
  webCheckin: number;
  localPassengers: number;
  localEconomy: number;
  localBusiness: number;
}

export interface ManifestParseResult {
  flights: ManifestFlight[];
  totalFlights: number;
  totalPassengers: number;
  totalBusinessPassengers: number;
  totalEconomyPassengers: number;
  totalBags: number;
  totalWeight: number;
  totalUncoveredDeviations: number;
  totalCoveredDeviations: number;
  totalMissingBaggageWeightCount?: number;
  totalEmds: number;
  totalLoyaltyCount: number;
  totalWebCheckin?: number;
  manifestDate: string;
  extractedTimestamp?: string;
}

export interface EmdMonetaryValue {
  currency: string;
  amount: number;
  rawAmount: string;
}

export interface EmdCouponDetail {
  couponNumber: string;
  airline: string;
  route: string;
  rfisc: string;
  status: string;
  quantity?: number;
  reasonForIssuanceSubCode: string;
  inConnectionWithDocument?: string;
  associationStatus?: string;
}

export interface EmdFopEntry {
  methodCode: string;
  methodDetails: string;
  amount?: string;
  approvalCode?: string;
  raw: string;
}

export interface TktDocumentRow {
  record_indicator: string;
  pnr_locator_id: string;
  pnr_create_date: string;
  primary_doc_nbr: string;
  vcr_create_date: string;
  transaction_date_time: string;
  airline_accounting_code: string;
  end_doc_nbr: string;
  vendor_name: string;
  point_of_tkt_issuance: string;
  validating_vendor_code: string;
  validating_vendor_nbr: string;
  pnr_purge_date: string;
  crs_pnr_locator: string;
  doc_issue_date: string;
  customer_full_name: string;
  agent_country_code: string;
  intl_doc_sale_code: string;
  tour_code: string;
  agent_sine: string;
  owning_city_code: string;
  aaa_city_code: string;
  doc_issue_aaa_iata_nbr: string;
  home_city_code: string;
  restrictions: string;
  curr_conver_rate: string;
  bank_sell_rate: string;
  bank_buy_rate: string;
  intl_clear_house_rate: string;
  exchg_tkt_amt: string;
  settlement_auth_code: string;
  base_fare_curr_code: string;
  base_fare_amt: string;
  total_fare_curr_code: string;
  total_doc_amt: string;
  equiv_base_fare_curr_code: string;
  equiv_base_fare_amt: string;
  data_ind: string;
  fare_calc: string;
  fare_calc_type: string;
  original_issue_date: string;
  original_issue_city: string;
  original_iata_nbr: string;
  original_fop: string;
  original_tkt_nbr: string;
  exchg_fop: string;
  addl_exchg_tkt_data: string;
  exchg_coupon: string;
  auto_price_code: string;
  doc_type_code: string;
  doc_status_code: string;
  passenger_type: string;
  source_system_id: string;
  oac_station_nbr: string;
  refundable_ind: string;
  commissionable_ind: string;
  interline_ind: string;
  emd_rfi_code: string;
  emd_type: string;
  tax_ex_ind: string;
  consumed_at_issue_ind: string;
  electronic_document_ind: string;
  manual_document_ind: string;
  voucher_refund_ind: string;
  rfi_code: string;
  rfi_txt: string;
  pta_svc_charge_curr_code: string;
  pta_svc_charge_amt: string;
  pta_add_funds_desc: string;
  pta_add_funds_curr_code: string;
  pta_add_funds_amt: string;
  exchg_change_fee_curr_code: string;
  exchg_change_fee_amt: string;
  other_fee_curr_code: string;
  other_fee_amt: string;
  add_collect_curr_code: string;
  add_collect_amt: string;
  oac_default_partition_code: string;
  oac_city_code: string;
  oac_acct_code: string;
  non_ref_fee_curr_code: string;
  non_ref_fee_amt: string;
  ob_fee_desc_text: string;
  ob_fee_pricing_code: string;
  ob_fee_waiver_code: string;
  ob_fee_total_curr_code: string;
  ob_fee_total: string;
  ob_fee_total_usd: string;
  priced_passenger_type: string;
  owner_curr_code: string;
  base_fare_owner_amt: string;
  base_fare_amt_usd: string;
  total_doc_owner_amt: string;
  total_doc_amt_usd: string;
}

export type DetailDataSource =
  | "MANUAL_WEMD"
  | "MANUAL_VCR"
  | "TKTDOCUMENT_DB"
  | "MANUAL_WEMD+TKTDOCUMENT"
  | "MANUAL_VCR+TKTDOCUMENT";

export interface EmdDocumentDetail {
  emdNumber: string;
  passengerName: string;
  pnr?: string;
  dateOfIssue?: string;
  totalCouponsCount?: number;
  reasonForIssuance: string;
  coupons: EmdCouponDetail[];
  baseValue?: EmdMonetaryValue;
  equivValue?: EmdMonetaryValue;
  totalValue?: EmdMonetaryValue;
  valueCalc?: string;
  fopEntries: EmdFopEntry[];
  fopSummary: string;
  endorsementsRestrictions?: string;
  issuedAt?: string;
  issuingOffice?: string;
  issuingStation?: string;
  issuingPointCode?: string;
  issuingAgent?: string;
  issuingAgentSignIn?: string;
  issuingStationNumber?: string;
  issuedInConnectionWith?: string;
  updatedAt?: string;
  wincmd?: string;
  tktDocument?: TktDocumentRow;
  dataSource?: "MANUAL_WEMD" | "TKTDOCUMENT_DB" | "MANUAL_WEMD+TKTDOCUMENT";
}

export interface PnrBagRoutingLeg {
  airline: string;
  flightNumber: string;
  boardPoint?: string;
  offPoint: string;
}

export interface PnrCheckedBagDetail {
  destination: string;
  airline: string;
  tag: string;
  weight: number | null;
  issuedByRaw: string; // e.g. JNB61P
  checkinStation: string; // e.g. JNB
  checkinAgent: string; // e.g. 61P
  checkinTimeRaw: string; // e.g. 0151
  checkinTime: string; // e.g. 01:51
  checkinDate: string; // e.g. 25NOV26
  checkinTimestamp: number; // sortable numeric YYYYMMDDHHMM
  statuses: string[]; // e.g. ["PRIORITY", "CXLD"] or ["VOLSEP"]
  isCancelled: boolean; // BAG STATUS CXLD
  isVolSep: boolean; // BAG STATUS VOLSEP
  isPriority: boolean; // BAG STATUS PRIORITY
  routingSummary?: string;
}

export interface PnrBagRoutingSection {
  routings: string[];
  routingLegs: PnrBagRoutingLeg[];
  passengerName: string;
  bags: PnrCheckedBagDetail[];
  checkedInPiecesDeclared?: number;
  totalWeightDeclared?: number | null;
  cabinBag?: string;
}

export interface PnrBagCheckinRecord {
  pnr: string;
  passengerNames: string[];
  sections: PnrBagRoutingSection[];
  allBags: PnrCheckedBagDetail[];
  wincmd: string;
  updatedAt?: string;
}

export interface TicketVcrMonetaryValue {
  currency: string;
  amount: number;
  rawAmount: string;
  isAddCollect?: boolean;
}

export interface TicketVcrCoupon {
  couponNumber: string; // e.g. '1', '2', '3', '4'
  stopoverCode?: string; // 'X' (transit/connection), 'O' (stopover), ''
  airline: string; // e.g. KP
  flightNumber: string; // e.g. '11', '0054'
  bookingClass: string; // e.g. J, D, Y
  date: string; // e.g. 15NOV26
  boardPoint: string; // e.g. ABJ
  offPoint: string; // e.g. LFW
  route: string; // e.g. ABJLFW
  time: string; // e.g. 1015A or 1415
  pnrStatus: string; // e.g. OK
  baggageAllowance: string; // e.g. 2PC
  status: string; // USED, OK, OPEN, EXCH, RFND, VOID, CKIN, CTRL
  fareBasis?: string; // e.g. JRT, DPX2M
  ffNumber?: string; // e.g. KP 863864315 GLD
  nvb?: string; // e.g. 25NOV26
  nva?: string; // e.g. 15JAN27
  flownFlightInfo?: string; // e.g. KP 0011 C 15NOV ABJLFW
  originatedDate?: string; // e.g. 15NOV
  marketedBy?: string;
  operatedBy?: string;
}

export type TicketVcrTaxCategory = "COMPANY_YQ" | "CARRIER_YR" | "PAYABLE_TAX";

export interface TicketVcrTaxItem {
  code: string; // e.g. YQ, YQF, YR, YRF, CI, FQ, OJ, RQ, J8, VO, Y4, YH, DF, HP, KQ, VH, ZE
  currency: string;
  amount: number;
  rawAmount: string;
  isPaidPreviously: boolean; // true when prefixed by 'PD' (reissue/exchange already collected)
  category: TicketVcrTaxCategory;
}

export interface TicketVcrFopEntry {
  kind: "FOP" | "A/C" | "ORIGINAL" | "EXCHANGE";
  method: string; // e.g. CASH, EFCASH, VI, CC
  currency?: string;
  amount?: number;
  raw: string;
}

export interface FareCalcSector {
  origin: string;
  destination: string;
  airline: string;
  isTransitPoint: boolean;
  distanceMiles?: number;
  weightRatio: number;
  proratedBaseNuc: number;
  proratedSurchargeNuc: number;
  proratedTotalNuc: number;
}

export interface FareCalcComponent {
  index: number;
  origin: string;
  destination: string;
  routingDisplay: string;
  fareBasis?: string;
  baseNuc: number;
  allocatedSurchargeNuc: number;
  effectiveNuc: number;
  sharePct: number;
  sectors: FareCalcSector[];
}

export interface FareCalcSurcharge {
  code: string; // Q, S, D, P
  cities: string; // e.g. ABJABJ, LFWLFW, ABJ
  fromCity?: string;
  toCity?: string;
  nucAmount: number;
}

export interface FareCalcBreakdown {
  raw: string;
  normalized: string;
  currency: string; // Usually NUC
  declaredTotalNuc: number;
  computedSumNuc: number;
  roe: number;
  localEquivalentFromNuc: number;
  components: FareCalcComponent[];
  surcharges: FareCalcSurcharge[];
  isValid: boolean;
}

export interface TicketVcrDetail {
  ticketNumber: string; // 13 digits e.g. 0325884397226
  dateOfIssue?: string; // e.g. 07NOV26
  issuingCity?: string; // e.g. ABJ, ABJCT, NDJCT, FIH
  issuingStation?: string; // 3-letter airport station e.g. ABJ, NDJ, FIH
  issuingChannel?: string; // CT, AP, 1G, etc.
  iataNumber?: string; // e.g. 39201816
  issuingAgent?: string; // e.g. ABJZ8R, ABJ04A
  pnr?: string; // e.g. CTBIGR (empty if PURGED)
  pnrRaw?: string; // e.g. PURGED/25NOV26 or CTBIGR/24NOV26
  countryCode?: string; // e.g. CI, CD, TD
  oac?: string;
  crs?: string;
  passengerName: string;
  nameRef?: string; // DOB e.g. 31MAY61
  totalCouponsCount: number;
  coupons: TicketVcrCoupon[];
  fareCalc?: string;
  fareCalcBreakdown?: FareCalcBreakdown;
  roe?: number;
  fcmi?: string;
  fcpi?: string;
  ticketedPsgrType?: string;
  pricedPsgrType?: string;
  baseFare?: TicketVcrMonetaryValue;
  equivPaid?: TicketVcrMonetaryValue;
  tfcTotal?: TicketVcrMonetaryValue;
  xtTotal?: TicketVcrMonetaryValue;
  ticketTotal?: TicketVcrMonetaryValue;
  feeTotal?: TicketVcrMonetaryValue;
  grandTotal?: TicketVcrMonetaryValue;
  taxes: TicketVcrTaxItem[];
  fopEntries: TicketVcrFopEntry[];
  fopSummary: string;
  isExchange: boolean;
  origTicketNumber?: string;
  origIssueDatePlace?: string;
  origIataNumber?: string;
  addCollectAmount?: number;
  changeFeeInfo?: string;
  endorsementsRestrictions?: string;
  tourCode?: string;
  docStatusCode?: string;
  dataSource?: "MANUAL_VCR" | "TKTDOCUMENT_DB" | "MANUAL_VCR+TKTDOCUMENT";
  tktDocument?: TktDocumentRow;
  wincmd: string;
  updatedAt?: string;
}

export type AgentStatusCode = "A" | "I";

export interface AgentEprRecord {
  id: string; // unique deduplicated key: `${station}|${agentIdFull}|${signIn}`
  station: string; // 3-letter station header e.g. HDQ, LFW, ABJ
  extractedDate: string; // e.g. 12OCT26
  extractedTime: string; // e.g. 0958A
  extractedTz: string; // e.g. CST
  agentIdFull: string; // e.g. 7777KP, 25655AOL
  agentIdNumeric: string; // e.g. 7777, 25655
  agencyCode: string; // e.g. KP, AOL, AWK, AFR
  isExternalAgency: boolean; // true when agencyCode !== "KP"
  initialMarker: string; // e.g. K, DX, CI
  name: string; // e.g. KPMOBILE
  status: AgentStatusCode; // "A" = Active, "I" = Inactive
  signIn: string; // A/S column e.g. MOB, C06, 61P
  compositeSignIn: string; // `${station}${signIn}` e.g. HDQMOB
  gr: string; // e.g. "0"
  ofc: string; // e.g. "0000"
  areaFlag: string; // "H" | "L" | ""
  scr: string; // e.g. "000", "015", "027"
  dutyCodes: string; // raw duty codes string e.g. "012456789#@-"
  dutyCodeTokens: string[]; // individual characters/symbols in dutyCodes
}

export interface AgentEprStationSummary {
  station: string;
  extractedDate: string;
  extractedTime: string;
  extractedTz: string;
  declaredTotalCount: number;
  parsedCount: number;
}

export interface AgentEprParseResult {
  agents: AgentEprRecord[];
  stations: AgentEprStationSummary[];
  totalCount: number;
  duplicatesRemoved: number;
  extractedDateSummary: string;
  sourceFileName?: string;
  importedAt: string;
}

export interface OfficeCodeRecord {
  id: string; // unique key: `${city}_${ac}_${officeCode}`
  officeCode: string; // 8 digits e.g. "03222516"
  officeCodeFormatted: string; // e.g. "032 22 51 6"
  airline: string; // e.g. "KP"
  city: string; // 3-letter IATA code e.g. "ABJ"
  ac: string; // accounting/channel code e.g. "CT", "AP", "IB", "MB", "IC"
  oac: string; // channel/OAC label e.g. "CTO", "ATO", "WEB"
  oacFull: string; // e.g. "0322251 CTO"
  tkt: boolean;
  bill: boolean;
  ntkt: boolean;
  ndc: boolean;
  asr: boolean;
  isDefault: boolean;
  vxcr: string; // e.g. "KP"
  source: "IMPORT" | "MANUAL";
  updatedAt: string;
}

export interface OfficeCodeImportResult {
  records: OfficeCodeRecord[];
  importedCount: number;
  createdCount: number;
  updatedCount: number;
  stationsFound: string[];
}

export interface SabreUserDraft {
  localId: string;
  city: string; // station / city e.g. "BJL"
  agentId: string; // numeric ID e.g. "925555"
  signIn: string; // S/I e.g. "28N"
  name: string; // full name e.g. "AAAA BBBBB"
  aso: string; // default "063"
  dutyCodes: string[]; // e.g. ["1"]
  ac: string; // e.g. "AP", "CT"
  oc: string; // 8-digit office code e.g. "03222004"
  isDefaultOac: boolean; // DEF-Y / DEF-N
  password: string; // default password e.g. "AAAABBBB"
  scr: string; // 3-digit SCR e.g. "025"
  creatorSignIn: string; // sign-in of the admin creating the user e.g. "HEA"
}