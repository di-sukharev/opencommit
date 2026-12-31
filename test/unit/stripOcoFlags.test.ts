import { hideGitValues, stripOcoFlags } from 'utils/stripOcoFlags';

describe('stripOcoFlags', () => {
  it.each([
    {
      argv: ['commit', '-c', 'incident', '--amend'],
      expected: ['commit', '--amend']
    },
    {
      argv: ['--context', '--yes', '--amend'],
      expected: ['--amend']
    },
    {
      argv: ['--amend', '-c'],
      expected: ['--amend']
    },
    {
      argv: ['-c', '--context', 'incident', '--amend'],
      expected: ['incident', '--amend']
    }
  ])(
    'consumes one token after a separate context flag',
    ({ argv, expected }) => {
      expect(stripOcoFlags(argv)).toEqual(expected);
    }
  );

  it.each([
    {
      argv: ['-c=', 'next'],
      expected: ['next']
    },
    {
      argv: ['--context=incident', '--amend'],
      expected: ['--amend']
    }
  ])(
    'does not consume a token after an equals context form',
    ({ argv, expected }) => {
      expect(stripOcoFlags(argv)).toEqual(expected);
    }
  );

  it('removes exact and equals boolean flags without consuming other args', () => {
    expect(
      stripOcoFlags(['--yes', '--amend', '-y=false', 'keep', '--fgm=1', 'tail'])
    ).toEqual(['--amend', 'keep', 'tail']);
  });

  it('preserves similarly named unknown flags', () => {
    const argv = [
      '-context',
      '--contextual=value',
      '--yes-please',
      '--fgm-extra',
      '-cx'
    ];

    expect(stripOcoFlags(argv)).toEqual(argv);
  });

  it('preserves the order of all forwarded arguments', () => {
    expect(
      stripOcoFlags([
        '--author=Example',
        '--yes',
        '--no-verify',
        '--context=incident',
        '--signoff'
      ])
    ).toEqual(['--author=Example', '--no-verify', '--signoff']);
  });

  it('continues filtering OpenCommit flags after the argument separator', () => {
    expect(
      stripOcoFlags(['--', '--yes', 'keep', '--context=incident', 'tail'])
    ).toEqual(['--', 'keep', 'tail']);
  });

  it('does not mutate the input argv', () => {
    const argv = ['--yes', '--context', 'incident', '--amend'];

    stripOcoFlags(argv);

    expect(argv).toEqual(['--yes', '--context', 'incident', '--amend']);
  });

  it.each([
    { argv: ['-ny'], expected: ['-n'] },
    { argv: ['-yn', '--amend'], expected: ['-n', '--amend'] },
    { argv: ['-ayv'], expected: ['-av'] },
    { argv: ['-yy'], expected: [] },
    { argv: ['-ny=false', 'tail'], expected: ['-n', 'tail'] },
    { argv: ['-nyc', 'incident', 'tail'], expected: ['-n', 'tail'] },
    { argv: ['-nc=incident', 'tail'], expected: ['-n', 'tail'] }
  ])(
    'removes OpenCommit flags from the group in $argv',
    ({ argv, expected }) => {
      expect(stripOcoFlags(argv)).toEqual(expected);
    }
  );

  it.each([
    { argv: ['-nymtypo fix'], expected: ['-nmtypo fix'] },
    { argv: ['-ym', 'typo'], expected: ['-m', 'typo'] },
    { argv: ['-ymc'], expected: ['-mc'] }
  ])('keeps the value of the git option in $argv', ({ argv, expected }) => {
    expect(stripOcoFlags(argv)).toEqual(expected);
  });

  it.each(
    [
      ['-Skey-y'],
      ['-mtypo'],
      ['-amy'],
      ['-uno'],
      ['-Fnotes/yc.txt'],
      ['-tcopy.txt'],
      ['-Cmy-branch'],
      ['-cmy-branch'],
      ['-m', '-y'],
      ['-am', '-ny'],
      ['-F', '-c', 'tail'],
      ['--message', '-y'],
      ['--message', '--context', '--amend'],
      ['--trailer', '--yes'],
      ['--', '-ny']
    ].map((argv) => ({ argv }))
  )('forwards $argv unchanged', ({ argv }) => {
    expect(stripOcoFlags(argv)).toEqual(argv);
  });
});

describe('hideGitValues', () => {
  it.each([
    { argv: ['-Skey', '-mtypo', '-uno', 'tail'], expected: ['tail'] },
    { argv: ['-nymtypo', '--amend'], expected: ['-ny', '--amend'] },
    { argv: ['-am', '-y', '-n'], expected: ['-a', '-n'] },
    { argv: ['--message', '-y', '-n'], expected: ['-n'] },
    { argv: ['--file', '--context', '-y'], expected: ['-y'] },
    { argv: ['-cmy-branch', 'tail'], expected: ['tail'] }
  ])('hides the git values in $argv', ({ argv, expected }) => {
    expect(hideGitValues(argv)).toEqual(expected);
  });

  it.each(
    [
      ['-ny', '-nyc', 'incident', '-c=must', '--context', 'commit'],
      ['models', '-rp', 'openai'],
      ['--message=body', '--yes'],
      ['--context', '--message', '--yes'],
      ['-nc', '--message', '-y'],
      ['--', '--message', '-y'],
      ['config', 'set', 'OCO_MODEL=my-model'],
      ['-h', '--help', '--version']
    ].map((argv) => ({ argv }))
  )('keeps $argv', ({ argv }) => {
    expect(hideGitValues(argv)).toEqual(argv);
  });
});
