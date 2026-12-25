import type { Event, NormalizedArticle, Citation, KeyFigure, ExtractedEntities } from "../shared/types.js";
import { extractEntities } from "../processor/entity-extractor.js";

interface RuleBasedResult {
  content: string;
  citations: Citation[];
  key_figures: KeyFigure[];
}

type TemplateGenerator = (
  event: Event,
  articles: NormalizedArticle[],
  entities: ExtractedEntities
) => RuleBasedResult;

const templates: Record<string, TemplateGenerator> = {
  data_release: generateDataRelease,
  policy_announcement: generatePolicyAnnouncement,
  market_movement: generateMarketMovement,
  default: generateDefault,
};

export function detectEventType(_event: Event, entities: ExtractedEntities): string {
  const indicators = entities.indicators;
  const orgs = entities.organizations;

  if (indicators.length > 0 && entities.percentages.length > 0) {
    return "data_release";
  }

  const policyOrgs = ["Fed", "Federal Reserve", "ECB", "European Central Bank", "FOMC", "BOE", "BOJ"];
  if (orgs.some((o) => policyOrgs.includes(o))) {
    return "policy_announcement";
  }

  const marketOrgs = ["NYSE", "NASDAQ", "S&P", "Dow Jones", "FTSE"];
  if (orgs.some((o) => marketOrgs.includes(o)) || entities.amounts.length > 0) {
    return "market_movement";
  }

  return "default";
}

function makeCitation(article: NormalizedArticle, idx: number): Citation {
  return {
    idx,
    title: article.title,
    url: article.url,
  };
}

function extractKeyFigures(entities: ExtractedEntities, articles: NormalizedArticle[]): KeyFigure[] {
  const figures: KeyFigure[] = [];

  for (const pct of entities.percentages.slice(0, 3)) {
    figures.push({
      label: entities.indicators[0] ?? "Change",
      value: pct.replace("%", ""),
      unit: "%",
      source_url: articles[0]?.url,
    });
  }

  for (const amt of entities.amounts.slice(0, 2)) {
    const match = amt.match(/\$([\d,.]+)\s*(billion|million|trillion|B|M|T)?/i);
    if (match) {
      figures.push({
        label: "Amount",
        value: match[1],
        unit: `$${match[2] ?? ""}`.trim(),
        source_url: articles[0]?.url,
      });
    }
  }

  return figures;
}

function generateDataRelease(
  _event: Event,
  articles: NormalizedArticle[],
  entities: ExtractedEntities
): RuleBasedResult {
  const citations: Citation[] = [];
  const indicatorList = entities.indicators.slice(0, 3).join(", ");
  const percentages = entities.percentages.slice(0, 2).join(" and ");

  let content = "";

  if (articles.length > 0) {
    citations.push(makeCitation(articles[0], 1));
    content += `New economic data shows ${indicatorList} figures have been released [1]. `;
  }

  if (percentages) {
    content += `Key readings include changes of ${percentages}`;
    if (articles.length > 1) {
      citations.push(makeCitation(articles[1], 2));
      content += ` [2]`;
    } else {
      content += ` [1]`;
    }
    content += `. `;
  }

  if (articles.length > 2) {
    citations.push(makeCitation(articles[2], 3));
    content += `Analysts are monitoring the implications for monetary policy and economic outlook [3].`;
  }

  return { content: content.trim(), citations, key_figures: extractKeyFigures(entities, articles) };
}

function generatePolicyAnnouncement(
  _event: Event,
  articles: NormalizedArticle[],
  entities: ExtractedEntities
): RuleBasedResult {
  const citations: Citation[] = [];
  const orgs = entities.organizations.slice(0, 2).join(" and ");
  const persons = entities.persons.slice(0, 2).join(" and ");

  let content = "";

  if (articles.length > 0) {
    citations.push(makeCitation(articles[0], 1));
    content += `${orgs || "Central bank"} issued a policy announcement [1]. `;
  }

  if (persons) {
    content += `${persons} addressed the economic outlook`;
    if (articles.length > 1) {
      citations.push(makeCitation(articles[1], 2));
      content += ` [2]`;
    } else {
      content += ` [1]`;
    }
    content += `. `;
  }

  if (entities.percentages.length > 0) {
    content += `Interest rate changes of ${entities.percentages[0]} were discussed`;
    const citIdx = citations.length + 1;
    if (articles.length >= citIdx) {
      citations.push(makeCitation(articles[citIdx - 1], citIdx));
      content += ` [${citIdx}]`;
    } else {
      content += ` [1]`;
    }
    content += `.`;
  }

  return { content: content.trim(), citations, key_figures: extractKeyFigures(entities, articles) };
}

function generateMarketMovement(
  _event: Event,
  articles: NormalizedArticle[],
  entities: ExtractedEntities
): RuleBasedResult {
  const citations: Citation[] = [];
  const amounts = entities.amounts.slice(0, 2).join(" and ");

  let content = "";

  if (articles.length > 0) {
    citations.push(makeCitation(articles[0], 1));
    content += `Market activity shows significant movements [1]. `;
  }

  if (amounts) {
    content += `Notable figures include ${amounts}`;
    if (articles.length > 1) {
      citations.push(makeCitation(articles[1], 2));
      content += ` [2]`;
    } else {
      content += ` [1]`;
    }
    content += `. `;
  }

  if (entities.percentages.length > 0) {
    content += `Changes of ${entities.percentages.slice(0, 2).join(" and ")} were observed`;
    const citIdx = citations.length + 1;
    if (articles.length >= citIdx) {
      citations.push(makeCitation(articles[citIdx - 1], citIdx));
      content += ` [${citIdx}]`;
    } else {
      content += ` [1]`;
    }
    content += `.`;
  }

  return { content: content.trim(), citations, key_figures: extractKeyFigures(entities, articles) };
}

function generateDefault(
  event: Event,
  articles: NormalizedArticle[],
  _entities: ExtractedEntities
): RuleBasedResult {
  const citations: Citation[] = [];
  let content = "";

  if (articles.length > 0) {
    citations.push(makeCitation(articles[0], 1));
    content += `${event.title} [1]. `;
  }

  if (articles.length > 1) {
    citations.push(makeCitation(articles[1], 2));
    content += `Multiple sources report on this development [2].`;
  }

  return { content: content.trim(), citations, key_figures: [] };
}

export function generateRuleBasedSummary(
  event: Event,
  articles: NormalizedArticle[]
): RuleBasedResult {
  // Extract full entities from articles text for template use
  const articleText = articles.map((a) => `${a.title} ${a.body}`).join(" ");
  const entities = extractEntities(articleText);

  const eventType = detectEventType(event, entities);
  const generator = templates[eventType] ?? templates.default;
  return generator(event, articles, entities);
}
