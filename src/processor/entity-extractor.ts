import type { ExtractedEntities } from "../shared/types.js";

// Dictionary-based NER
const ORGANIZATIONS = [
  "Federal Reserve", "Fed", "ECB", "European Central Bank",
  "IMF", "International Monetary Fund", "World Bank",
  "BLS", "Bureau of Labor Statistics", "Treasury",
  "SEC", "FOMC", "Bank of England", "BOE", "BOJ", "Bank of Japan",
  "PBOC", "People's Bank of China", "OECD", "WTO",
  "NYSE", "NASDAQ", "S&P", "Dow Jones", "FTSE",
  "Goldman Sachs", "JPMorgan", "Morgan Stanley", "BlackRock",
];

const INDICATORS = [
  "GDP", "CPI", "PPI", "PCE", "NFP", "PMI",
  "unemployment rate", "inflation rate", "interest rate",
  "federal funds rate", "consumer confidence",
  "retail sales", "housing starts", "industrial production",
  "trade balance", "current account", "budget deficit",
  "yield curve", "treasury yield", "bond yield",
  "core inflation", "headline inflation",
  "nonfarm payrolls", "initial claims", "jobless claims",
];

const PERSONS = [
  "Powell", "Jerome Powell",
  "Lagarde", "Christine Lagarde",
  "Yellen", "Janet Yellen",
  "Bailey", "Andrew Bailey",
  "Ueda", "Kazuo Ueda",
  "Georgieva", "Kristalina Georgieva",
];

const PERCENTAGE_RE = /[-+]?\d+(?:\.\d+)?%/g;
const AMOUNT_RE = /\$\d+(?:\.\d+)?(?:\s*(?:billion|million|trillion|B|M|T))?/gi;
const QUARTER_RE = /Q[1-4]\s*(?:20\d{2}|\d{2})/gi;

function findMatches(text: string, dictionary: string[]): string[] {
  const found: string[] = [];
  const lowerText = text.toLowerCase();
  for (const term of dictionary) {
    if (lowerText.includes(term.toLowerCase())) {
      found.push(term);
    }
  }
  return [...new Set(found)];
}

function findRegexMatches(text: string, regex: RegExp): string[] {
  const matches = text.match(regex);
  return matches ? [...new Set(matches)] : [];
}

export function extractEntities(text: string): ExtractedEntities {
  return {
    organizations: findMatches(text, ORGANIZATIONS),
    indicators: findMatches(text, INDICATORS),
    persons: findMatches(text, PERSONS),
    percentages: findRegexMatches(text, PERCENTAGE_RE),
    amounts: findRegexMatches(text, AMOUNT_RE),
    quarters: findRegexMatches(text, QUARTER_RE),
  };
}

