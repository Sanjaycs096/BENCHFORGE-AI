import 'dotenv/config';
import { createBenchforgeServices } from '../src/core/BenchforgeContainer.ts';

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const strict = args.includes('--strict');
  const modelFlagIdx = args.indexOf('--model');
  const modelOverride = modelFlagIdx !== -1 ? args[modelFlagIdx + 1] : undefined;

  const services = createBenchforgeServices();
  const settings = await services.config.getSettings();
  console.log('=== BENCHFORGE AI Gemini Live Check ===');
  console.log(`Configured Primary  : ${modelOverride ?? settings.geminiModel}`);
  console.log(`Configured Fallback : ${settings.fallbackGeminiModel ?? 'none'}`);
  console.log(`GEMINI_API_KEY      : ${services.gemini.isConfigured() ? 'SET' : 'MISSING'}`);

  const probe = await services.gemini.verifyModelAndProbe({
    model: modelOverride,
    runStructured: true,
  });

  console.log(
    `Discovery Source    : ${probe.discoverySource} (modelInCatalog=${probe.discoveredInApiCatalog ?? 'unknown'})`,
  );
  console.log(
    `Text Probe          : status=${probe.connectionTest.status}, model=${probe.connectionTest.actualModel ?? probe.connectionTest.model}, latency=${probe.connectionTest.latencyMs ?? '-'}ms${probe.connectionTest.errorCode ? `, error=${probe.connectionTest.errorCode}` : ''}`,
  );
  console.log(`  Message           : ${probe.connectionTest.message}`);
  if (probe.structuredTest) {
    console.log(
      `Structured JSON     : status=${probe.structuredTest.status}, ajvValidated=${probe.structuredTest.ajvValidated}, model=${probe.structuredTest.actualModel}, latency=${probe.structuredTest.latencyMs ?? '-'}ms${probe.structuredTest.errorCode ? `, error=${probe.structuredTest.errorCode}` : ''}`,
    );
    console.log(`  Message           : ${probe.structuredTest.message}`);
  }

  const usage = probe.structuredTest?.usage ?? probe.connectionTest.usage;
  console.log(
    `Budgets             : requests=${usage.requestsUsed}/${usage.requestBudget}, tokens=${usage.totalTokensUsed}/${usage.tokenBudget}`,
  );

  if (!probe.ready && (strict || services.gemini.isConfigured())) {
    console.error(`Gemini verification failed: ${probe.errors.join(' ')}`);
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('gemini:check failed:', err instanceof Error ? err.message : String(err));
  process.exit(1);
});
