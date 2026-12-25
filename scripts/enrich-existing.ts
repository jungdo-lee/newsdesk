import 'dotenv/config';
import { query } from '../src/db/pool.js';
import { enrichArticleBodies } from '../src/processor/content-enricher.js';
import type { NormalizedArticle } from '../src/shared/types.js';

async function main() {
    console.log('Fetching articles with empty body...');
    const result = await query<NormalizedArticle>(
        `SELECT * FROM articles WHERE length(body) < 200 LIMIT 100`
    );

    const articles = result.rows;
    console.log(`Found ${articles.length} articles to enrich.`);

    if (articles.length === 0) {
        console.log('Nothing to enrich.');
        return;
    }

    const enriched = await enrichArticleBodies(articles);

    let updated = 0;
    for (let i = 0; i < enriched.length; i++) {
        if (enriched[i].body.length > (articles[i].body?.length ?? 0)) {
            await query(
                `UPDATE articles SET body = $1 WHERE id = $2`,
                [enriched[i].body, enriched[i].id]
            );
            updated++;
            console.log(`  ✓ ${enriched[i].title.slice(0, 60)} (${enriched[i].body.length} chars)`);
        }
    }

    console.log(`\nDone. Updated ${updated}/${articles.length} articles.`);
    process.exit(0);
}

main().catch((err) => {
    console.error('Enrichment failed:', err);
    process.exit(1);
});
