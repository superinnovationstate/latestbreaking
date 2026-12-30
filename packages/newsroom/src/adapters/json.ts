/** JSON services: the Federal Register, TreasuryDirect auctions and Treasury Fiscal Data. Each has one strict reader. */
import type { SourceEntry } from "../registry.ts";
import { adapterResult, cleanTitle, officialUrl, utcOf, type AdapterResult, type FoundItem } from "./found.ts";

type Json = Readonly<Record<string, unknown>>;
const isObject = (v: unknown): v is Json => typeof v === "object" && v !== null && !Array.isArray(v);

const parse = (bytes: Uint8Array): unknown => JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));

const MAX_RECORDS = 10_000;

function records(value: unknown, what: string): readonly Json[] {
  if (!Array.isArray(value) || value.length > MAX_RECORDS || !value.every(isObject)) throw new Error(`${what} is not a list of records`);
  return value;
}

function text(record: Json, key: string): string {
  const v = record[key];
  if (typeof v !== "string" || v === "") throw new Error(`A record has no '${key}'`);
  return v;
}

const optionalDate = (record: Json, key: string): string | undefined => {
  const v = record[key];
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return undefined;
  const parsed = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(v) ? v : undefined;
};

export function readFederalRegister(bytes: Uint8Array, source: Pick<SourceEntry, "url" | "allowedHosts">): AdapterResult {
  const body = parse(bytes);
  if (!isObject(body)) throw new Error("The Federal Register answered without results");
  // With no match the service leaves `results` out and says how many there were.
  if (body["count"] === 0) return adapterResult([]);
  const items = records(body["results"], "results").map((r): FoundItem => {
    const documentNumber = text(r, "document_number");
    const url = officialUrl(text(r, "html_url"), source.url, source.allowedHosts);
    if (!/^[A-Z0-9-]{5,20}$/i.test(documentNumber) || url === null) throw new Error("A Federal Register document has no usable number or address");
    const effectiveOn = optionalDate(r, "effective_on");
    return {
      externalId: documentNumber,
      title: cleanTitle(text(r, "title")),
      url,
      claimedUtc: utcOf(text(r, "publication_date")),
      documentType: cleanTitle(text(r, "type")),
      ...(effectiveOn === undefined ? {} : { effectiveOn }),
    };
  });
  return adapterResult(items);
}

/** Treasury auctions. The offering has no page of its own, so the address is the auction query that lists it. */
export function readAuctions(bytes: Uint8Array): AdapterResult {
  const items = records(parse(bytes), "auctions").map((r): FoundItem => {
    const cusip = text(r, "cusip");
    const auctioned = text(r, "competitiveAuctionCloseDate");
    if (!/^[0-9A-Z]{9}$/.test(cusip)) throw new Error("An auction has no CUSIP");
    return {
      externalId: `${cusip}:${auctioned.slice(0, 10)}`,
      title: cleanTitle(`${text(r, "securityTerm")} ${text(r, "securityType")} auction`),
      url: `https://www.treasurydirect.gov/TA_WS/securities/search?cusip=${cusip}&format=json`,
      claimedUtc: utcOf(text(r, "announcementDate").slice(0, 10)),
    };
  });
  return adapterResult(items);
}

/** Fiscal Data tables. Only the newest record date matters here: the service can answer normally with old data. */
export function readFiscalData(bytes: Uint8Array, source: Pick<SourceEntry, "url">): AdapterResult {
  const body = parse(bytes);
  if (!isObject(body)) throw new Error("Fiscal Data answered without a table");
  const items = records(body["data"], "data").map((r): FoundItem => {
    const day = text(r, "record_date");
    return { externalId: day, title: `Record of ${day}`, url: source.url, claimedUtc: utcOf(day) };
  });
  return adapterResult(items);
}
