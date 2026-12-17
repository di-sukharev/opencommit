import { execFileSync } from 'child_process';
import {
  mkdtempSync,
  mkdirSync,
  rmSync,
  writeFileSync,
  realpathSync
} from 'fs';
import { tmpdir } from 'os';
import { dirname, join } from 'path';
import { getDiff } from 'utils/git';

describe('getDiff', () => {
  const originalCwd = process.cwd();
  let repoDir: string;

  beforeEach(() => {
    repoDir = realpathSync(mkdtempSync(join(tmpdir(), 'oco-git-')));
    execFileSync('git', ['init', '-q'], { cwd: repoDir });
    process.chdir(repoDir);
  });

  afterEach(() => {
    process.chdir(originalCwd);
    rmSync(repoDir, { force: true, recursive: true });
  });

  const stage = (files: Record<string, string>) => {
    for (const [name, content] of Object.entries(files)) {
      mkdirSync(dirname(join(repoDir, name)), { recursive: true });
      writeFileSync(join(repoDir, name), content);
    }
    execFileSync('git', ['add', '--', ...Object.keys(files)], {
      cwd: repoDir
    });
  };

  // svgo and svgr read .svgo.yml and .svgrrc; they are text config, not images
  it('keeps text files whose name only contains an image extension', async () => {
    const files = ['.svgo.yml', '.svgrrc', 'icons.png.d.ts'];
    stage(Object.fromEntries(files.map((name) => [name, `${name}: 1\n`])));

    const diff = await getDiff({ files });

    for (const name of files) expect(diff).toContain(`b/${name}`);
  });

  it('excludes image files by extension', async () => {
    const files = ['logo.svg', 'photo.JPG', 'src/anim.gif', 'kept.ts'];
    stage(Object.fromEntries(files.map((name) => [name, `${name}\n`])));

    const diff = await getDiff({ files });

    expect(diff).toContain('b/kept.ts');
    for (const name of files.slice(0, 3)) expect(diff).not.toContain(name);
  });
});
