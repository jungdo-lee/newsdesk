import type { RawArticle, SourceConfig } from "../../shared/types.js";
import { FRED_API_KEY } from "../../shared/config.js";
import { createLogger } from "../../shared/logger.js";

const log = createLogger("api-fetcher");

type Parser = (data: unknown, source: SourceConfig) => RawArticle[];

const parsers: Record<string, Parser> = {
  fred: parseFred,
  bls: parseBls,
  generic_json: parseGenericJson,
};

export async function fetchApi(source: SourceConfig): Promise<RawArticle[]> {
  let url = source.url;

  // FRED requires API key as query param
  if (source.parser === "fred") {
    if (!FRED_API_KEY) {
      log.warn("FRED_API_KEY not set, skipping FRED source", { sourceId: source.id });
      return [];
    }
    const sep = url.includes("?") ? "&" : "?";
    url = `${url}${sep}api_key=${FRED_API_KEY}`;
  }

  // BLS v2 API requires POST with JSON body
  const fetchOptions: RequestInit = {};
  if (source.method === "POST" && source.body) {
    fetchOptions.method = "POST";
    fetchOptions.headers = { "Content-Type": "application/json" };
    fetchOptions.body = JSON.stringify(source.body);
  }

  const response = await fetch(url, fetchOptions);

  if (!response.ok) {
    throw new Error(`API fetch failed: ${response.status} ${response.statusText}`);
  }

  const data = await response.json();
  const parserName = source.parser ?? source.id;
  const parser = parsers[parserName];

  if (!parser) {
    log.error("Unknown parser", { parser: parserName, sourceId: source.id });
    return [];
  }

  return parser(data, source);
}

interface FredResponse {
  observations?: Array<{
    date: string;
    value: string;
    realtime_start: string;
  }>;
}

function parseFred(data: unknown, source: SourceConfig): RawArticle[] {
  const fred = data as FredResponse;
  if (!fred.observations?.length) return [];

  return fred.observations
    .filter((obs) => obs.value !== ".")
    .slice(0, 10)
    .map((obs) => ({
      source_id: source.id,
      external_id: `fred-${obs.date}-${obs.realtime_start}`,
      title: `FRED Data Release: ${obs.date}`,
      url: source.url,
      body: `Economic indicator value: ${obs.value} for date ${obs.date}`,
      published_at: new Date(obs.realtime_start).toISOString(),
      topic: source.topics[0],
    }));
}

interface BlsResponse {
  Results?: {
    series?: Array<{
      seriesID: string;
      data: Array<{
        year: string;
        period: string;
        periodName: string;
        value: string;
      }>;
    }>;
  };
}

function parseBls(data: unknown, source: SourceConfig): RawArticle[] {
  const bls = data as BlsResponse;
  const series = bls.Results?.series;
  if (!series?.length) return [];

  const articles: RawArticle[] = [];
  for (const s of series) {
    for (const d of s.data.slice(0, 5)) {
      articles.push({
        source_id: source.id,
        external_id: `bls-${s.seriesID}-${d.year}-${d.period}`,
        title: `BLS ${s.seriesID}: ${d.periodName} ${d.year}`,
        url: source.url,
        body: `${s.seriesID} reported ${d.value} for ${d.periodName} ${d.year}`,
        published_at: new Date(`${d.year}-${d.period.replace("M", "")}-01`).toISOString(),
        topic: source.topics[0],
      });
    }
  }
  return articles;
}

function parseGenericJson(data: unknown, source: SourceConfig): RawArticle[] {
  if (Array.isArray(data) && data.length === 2 && Array.isArray(data[1])) {
    const items = data[1] as Array<Record<string, Record<string, string> | string | number | null>>;
    return items.slice(0, 10).map((item, i) => {
      const indicator = item.indicator as Record<string, string> | undefined;
      const country = item.country as Record<string, string> | undefined;
      return {
        source_id: source.id,
        external_id: `${source.id}-${item.date ?? i}`,
        title: `${source.id}: ${indicator?.value ?? "Data"} (${item.date ?? ""})`,
        url: source.url,
        body: `Value: ${item.value} for ${country?.value ?? ""} (${item.date ?? ""})`,
        published_at: item.date ? new Date(`${item.date}-01-01`).toISOString() : new Date().toISOString(),
        topic: source.topics[0],
      };
    });
  }

  log.warn("Unrecognized JSON structure", { sourceId: source.id });
  return [];
}
