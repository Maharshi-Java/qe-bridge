// Pure policy shared with the folder picker. The server repeats every check.
export const projectLimits = { entries: 512, file: 262144, total: 4194304, archive: 2097152, json: 6291456 };
export type ProjectRequest = { name: string; parameterize?:boolean; additions?:{path:string;data:string}[]; mappings?:string[] } & (
  { files: ({ path: string; data: string; size?: never } | { path: string; size: number; data?: never })[] } | { zip: string }
);

export function environmentPath(path:string) {
  return path.split(/[\\/]/).some(part=>/^\.env(?:[._-]|$)/i.test(part));
}

export function excluded(path: string) {
  const parts = path.toLowerCase().split('/');
  const name = parts.pop()!;
  if (parts.some(p => /^(?:\.git|\.idea|\.gradle|\.vscode|node_modules|target|build|dist|out|coverage|reports?|karate-reports?|surefire-reports|allure-results|playwright-report|test-results|cucumber-reports|karate-reports-[\w.-]+|tmp|temp|__macosx)$/.test(p))
    || /(?:~|\.(?:tmp|temp|bak|swp|log|class|exe|dll|so|bin|o|pyc|jar|war))$/.test(name)
    || /^(?:\.ds_store|karate-summary\.html)$/.test(name)) return 'Generated or excluded';
  if (parts.some(p => /^(?:\.auth|\.ssh|\.aws|credentials|secrets?|\.env)$/.test(p))
    || environmentPath(path) || /(?:^|[._-])(?:credentials?|secrets?|keystore|truststore|cookies?|tokens?|session|auth[-_]?state|storage[-_]?state|authentication[-_]?state|id_rsa|id_ed25519|id_ecdsa|id_dsa|kubeconfig|cacerts)(?:$|[._-])/.test(name)
    || /^(?:auth|authentication|storage[-_]?state|auth[-_]?state)(?:[._-].*)?\.json$|\.(?:pem|key|crt|cer|der|p12|pfx|jks|keystore|kdb|bks|p7b|ppk|jceks|csr|asc|gpg)$/.test(name)) return 'Sensitive file excluded';
}
