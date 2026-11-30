export interface GitPushOptions {
  remote: string;
  verbose: boolean;
}

export function buildGitPushArgs(
  { remote, verbose }: GitPushOptions,
  upstreamBranch: string | null
): string[] {
  const args = ['push'];

  if (verbose) args.push('--verbose');
  args.push(remote);

  if (upstreamBranch !== null) args.push('--set-upstream', upstreamBranch);

  return args;
}
