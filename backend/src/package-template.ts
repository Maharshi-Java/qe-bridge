import type { Settings } from './profiles.js';

export function playwrightConfig(testDir:string, destinations:string[]) {
  return [
    'import { defineConfig } from "@playwright/test";',
    'if (process.env.QE_NON_PRODUCTION !== "confirmed") throw new Error("Confirm isolated non-production use first");',
    'function destination(value: string | undefined) {',
    '  if (!value) throw new Error("Missing required destination");',
    '  let url: URL;',
    '  try { url = new URL(value); } catch { throw new Error("Invalid destination"); }',
    '  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash || /(^|[.-])prod(uction)?([.-]|$)/i.test(url.hostname))',
    '    throw new Error("Use an approved non-production HTTPS destination without credentials");',
    '  return value;',
    '}',
    ...destinations.filter(n=>n!=='QE_BASE_URL').map(n=>'destination(process.env.'+n+');'),
    'export default defineConfig({',
    '  testDir: '+JSON.stringify(testDir)+',',
    '  workers: 1, fullyParallel: false, retries: 0,',
    '  use: { baseURL: destination(process.env.QE_BASE_URL) },',
    '  outputDir: "test-results/artifacts",',
    '  reporter: [["json", { outputFile: "test-results/results.json" }],',
    '    ["html", { outputFolder: "playwright-report", open: "never" }]],',
    '});','',
  ].join('\n');
}
export const packageDefinition={
  name:'qe-bridge-candidate',version:'0.0.0',private:true,engines:{node:'>=24'},
  scripts:{typecheck:'tsc --noEmit',list:'playwright test --list',test:'playwright test',report:'playwright show-report playwright-report'},
  devDependencies:{'@playwright/test':'1.66.1','@types/node':'24.19.5',typescript:'5.9.3'},
};
export const tsconfig={compilerOptions:{target:'ES2022',module:'ESNext',moduleResolution:'Bundler',
  strict:true,noEmit:true,skipLibCheck:true,types:['node']},include:['**/*.ts'],exclude:['node_modules']};
export const ignore=['node_modules/','.env','.env.*','!.env.example','test-results/','playwright-report/','.auth/',''].join('\n');

export function guide(mode:string,profile:string,s:Settings,variables:string[],validation:string,review:string,issues:number) {
  return [
    '# QE Bridge · '+profile+' candidate','',
    mode==='review'?'**INCOMPLETE REVIEW PACKAGE. Resolve outstanding work before use.**':'**Review completed. Execution requires separate authorization.**',
    '', 'Static validation '+validation+' · Review '+review+' · Runtime NOT_PERFORMED.',
    'Static checks and local decisions cannot establish behavioral equivalence or release approval.',
    'Review all files and '+issues+' outstanding static findings in migration/unresolved-items.json.',
    'Check migration/dependency-report.json for unsupported dependencies and missing helper behavior.',
    'Review assisted assertions, skips, authentication scope, timeout assumptions and destination mappings manually.',
    '', '## Layout','',
    'Tests live under `'+s.testDir+'`. Keep the relative imports and run from this project root.',
    'Where generated, tests import reusable functions from `'+s.helperDir+'`, clients from `'+s.clientDir+
      '` and fixtures from `'+s.fixtureDir+'`. Data readers use `'+s.dataDir+'`.',
    '', '## Authorized isolated setup only','',
    'Never target production or banking systems. Inspect the code, dependencies and environment before installing or loading modules.',
    'Use Node.js 24 and npm. From the extracted root, run `npm install --ignore-scripts` with an approved registry.',
    'No lockfile is supplied. Review and retain the resulting package-lock.json. Use `npm run typecheck` for static checks.',
    '', '## Private local configuration','',
    'The exported .env.example contains empty entries. Keep it empty for sharing. Create your own .env locally only when authorized.',
    'PowerShell users can run `Copy-Item .env.example .env` and Bash users can run `cp .env.example .env` if .env does not already exist.',
    'Supply private values in that local copy. Never upload or commit .env. It is excluded from Git and from this package.',
    'Playwright does not automatically load .env here. Load it into the process with your approved local environment tooling, or set session variables directly.',
    'Required environment names for this project','',...variables.map(name=>'- `'+name+'`'),'',
    'Required names are listed in .env.example. Set each URL to an approved isolated HTTPS destination.',
    'Example shell values below are fictional. Replace them only after independent authorization.',
    '', '### PowerShell','', '```powershell',
    ...variables.filter(n=>n.startsWith("QE_")).map(n=>"$env:"+n+" = '"+(n==='QE_NON_PRODUCTION'?'confirmed':'https://sandbox.invalid')+"'"),
    '```','','### Bash','', '```sh',
    ...variables.filter(n=>n.startsWith("QE_")).map(n=>"export "+n+"='"+(n==='QE_NON_PRODUCTION'?'confirmed':'https://sandbox.invalid')+"'"),
    '```','',
    'Confirmation is a safeguard. It cannot verify the environment. Literal .invalid URLs in tests remain synthetic.',
    'Explicit URLs take precedence over the Playwright base URL. Never put credentials in URLs or source files.',
    'Even `npm run list` loads configuration and test modules. Only after review and explicit authorization in isolation,',
    'use `npm run list` to inspect tests and `npm test` to run them. These commands are never run by QE Bridge.',
    'A future run writes test-results/results.json and playwright-report/. View HTML with `npm run report`.',
    'Keep reports private. See migration/manifest.json for SHA-256 fingerprints. They do not authenticate reviewers.','',
  ].join('\n');
}
