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
  const manifest = await services.repository.prepareLocalClone(args);
  console.log('=== BENCHFORGE AI Local Repository Prepared ===');
  console.log(`Repository       : ${manifest.repositoryOwner}/${manifest.repositoryName}`);
  console.log(`Selected Release : ${manifest.selectedRelease ?? '(commit SHA)'}`);
  console.log(`Pinned Commit    : ${manifest.commitHash}`);
  console.log(`Acquisition Mode : ${manifest.acquisitionMode}`);
  console.log(`Status           : ${manifest.verificationStatus}`);
  console.log(`Clean Tree       : ${manifest.workingTreeClean}`);
  console.log(`Clone Path       : ${manifest.localClonePath}`);
}

main().catch((err) => {
  console.error('repo:prepare failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
