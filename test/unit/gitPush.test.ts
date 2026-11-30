import { buildGitPushArgs, GitPushOptions } from 'utils/gitPush';

describe('buildGitPushArgs', () => {
  it.each<{
    name: string;
    options: GitPushOptions;
    upstreamBranch: string | null;
    expected: string[];
  }>([
    {
      name: 'uses verbose remote push with an existing upstream',
      options: { remote: 'origin', verbose: true },
      upstreamBranch: null,
      expected: ['push', '--verbose', 'origin']
    },
    {
      name: 'appends the branch to a verbose remote push',
      options: { remote: 'origin', verbose: true },
      upstreamBranch: 'feature/refactor',
      expected: [
        'push',
        '--verbose',
        'origin',
        '--set-upstream',
        'feature/refactor'
      ]
    },
    {
      name: 'appends the branch to a selected remote push',
      options: { remote: 'upstream', verbose: false },
      upstreamBranch: 'feature/refactor',
      expected: ['push', 'upstream', '--set-upstream', 'feature/refactor']
    }
  ])('$name', ({ options, upstreamBranch, expected }) => {
    expect(buildGitPushArgs(options, upstreamBranch)).toEqual(expected);
  });
});
