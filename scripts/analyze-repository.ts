import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

function parseArgs(argv: string[]): { releaseTag?: string; commitSha?: string } {
  const result: { releaseTag?: string; commitSha?: string } = {};
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--release' && argv[i + 1]) {
      result.releaseTag = argv[++i];
    } else if (arg === '--commit' && argv[i + 1]) {
      result.commitSha = argv[++i];
    }
  }
  return result;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  const services = createBenchforgeServices();

  const manifest = await services.repository.getBaselineManifest();
  if (args.releaseTag || args.commitSha || !manifest.commitHash) {
    if (!args.releaseTag && !args.commitSha) {
      const releases = await services.repository.getStableReleases();
      if (releases.length === 0) {
        throw new Error('No stable releases found for pallets/click.');
      }
      await services.repository.resolveBaseline({ releaseTag: releases[0].tagName });
    } else {
      await services.repository.resolveBaseline(args);
    }
  }

  const analysis = await services.analyzer.analyzeCurrentBaseline();
  console.log('=== BENCHFORGE AI Repository Analysis ===');
  console.log(`Repository       : ${analysis.repositoryFullName}`);
  console.log(`Commit Hash      : ${analysis.commitHash}`);
  console.log(`Source Mode      : ${analysis.sourceMode}`);
  console.log(`Analysis Mode    : ${analysis.analysisMode}`);
  console.log(`Source Files     : ${analysis.sourceFiles.length}`);
  console.log(`Test Files       : ${analysis.testFiles.length}`);
  console.log(`Symbols          : ${analysis.symbols.length}`);
  console.log(`Discovered Tests : ${analysis.discoveredTestIdentifiers.length}`);
  if (analysis.limitations.length > 0) {
    console.log('Limitations:');
    for (const l of analysis.limitations) {
      console.log(` - ${l}`);
    }
  }
}

main().catch((err) => {
  console.error('repo:analyze failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
