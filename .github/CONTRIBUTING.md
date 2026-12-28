# Contribution Guidelines

Thanks for considering contributing to the project.

## How to contribute

1. Fork the project repository on GitHub.
2. Clone your forked repository locally.
3. Create a new branch for your changes.
4. Make your changes and commit them with descriptive commit messages.
5. Push your changes to your forked repository.
6. Create a pull request from your branch to the `master` branch. Pull requests targeting `dev` should be retargeted to `master` before review.

## Getting started

Use Node.js 20 and npm 10 when you update dependencies and validate the lockfile. These versions match the test workflow.

Run `npm run test:e2e:prompt-module:run` with these versions to validate the commitlint fixture lockfiles too.

The `content-type` override keeps Octokit's response parser compatible with Node.js 20. Remove it when Octokit's dependency supports this runtime.

To get started, follow these steps:

1. Clone the project repository locally.
2. Install dependencies with `npm ci`.
3. Run the project with `npm run dev`.
4. See [issues](https://github.com/di-sukharev/opencommit/issues) or [TODO.md](TODO.md) to help the project.

## Check commit signing by hand

The end-to-end tests use a fake `gpg`. If you change how OpenCommit runs `git commit`, also try the dialog of `pinentry-curses`. You need a GPG key with a passphrase or a PIN, and `user.signingKey` set to that key.

1. Put `pinentry-program` and the path of `pinentry-curses` in `~/.gnupg/gpg-agent.conf`.
2. Run `export GPG_TTY=$(tty)` and `gpgconf --kill gpg-agent`. GPG then asks for the passphrase again.
3. Run `npm run build`.
4. In a test repository, run `git config commit.gpgSign true`, stage a file, run `node <your clone>/out/cli.cjs` and confirm the message.
5. Type the passphrase. The dialog must stay intact. `git log -1 --show-signature` must show a good signature.

## Commit message guidelines

Use the library to generate commits, stage the files and run `npm run dev` :)

## Reporting issues

If you encounter any issues while using the project, please report them on the GitHub issue tracker. When reporting issues, please include as much information as possible, such as steps to reproduce the issue, expected behavior, and actual behavior.

## Contacts

If you have any questions about contributing to the project, please contact by [creating an issue](https://github.com/di-sukharev/opencommit/issues) on the GitHub issue tracker.

## License

By contributing to this project, you agree that your contributions will be licensed under the MIT license, as specified in the `LICENSE` file in the root of the project.
