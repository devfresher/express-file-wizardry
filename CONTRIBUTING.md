# Help us Improve express-file-wizardry

Thank you for considering contributing to express-file-wizardry! Your contributions help make this project better.

## How to Contribute

If you have a suggestion, bug report, or want to contribute code, follow these steps:

1. **Fork the Repository:**
   - Click the "Fork" button in the upper right corner of this repository.

2. **Clone Your Fork:**
   - Clone the repository to your local machine with `git clone https://github.com/devfresher/express-file-wizardry.git`.
   - Navigate to the project folder using `cd express-file-wizardry`.

3. **Create a Branch:**
   - Create a new branch for your contribution using `git checkout -b feature/your-feature` for features or `bugfix/your-bugfix` for bug fixes.

4. **Make Changes:**
   - Make your changes in the codebase. Ensure your code follows the existing style and conventions.

5. **Test:**
   - Add tests for your changes in `test/`, then run `npm test`, `npm run lint` and `npm run format:check`.
   - For changes to S3 or Azure storage, also run `npm run test:storage`. It needs Docker, but no cloud account.
   - If you change the docs, the examples or an option, run `npm run check:docs` after `npm run build`.
   - To compare performance with plain Multer, run `npm run bench`. See [the benchmark guide](docs/benchmarks.md).
   - Fixes for version 2 go to the `2.x` branch. Everything else goes to `main`.

6. **Commit Changes:**
   - Commit your changes with a descriptive commit message: `git commit -m "Add feature"`.
   - Please follow [conventional commit messages](https://www.conventionalcommits.org/) if possible.

7. **Push Changes:**
   - Push your changes to your fork with `git push origin feature/your-feature`.

8. **Create a Pull Request:**
   - Open a pull request on the [express-file-wizardry repository](https://github.com/devfresher/express-file-wizardry).
   - Provide a clear title and description of your changes.

## Where Things Are

| Folder | What it does |
|---|---|
| `src/uploader` | `createUploader` and the Express middleware |
| `src/request` | Receives one upload: parsing, limits, storing and cleaning up |
| `src/rules` | Checks and prepares the rule of each field |
| `src/file-types` | Known types, presets and `accept`. `formats` has the code that recognises each format |
| `src/storage` | The storage adapters |
| `src/testing` | Tests for custom storage adapters |
| `src/utils` | Checks for options, sizes and keys |

Interfaces shared within a folder are in its `types.ts`. Limits used in several places are in `src/constants.ts`, and the rest are at the top of the file that uses them.

## Code of Conduct

This project follows the [Contributor Covenant Code of Conduct](CODE_OF_CONDUCT.md). By participating, you are expected to uphold this code.

## Issues and Discussions

If you encounter issues or have ideas, feel free to open an [issue](https://github.com/devfresher/express-file-wizardry/issues) or start a [discussion](https://github.com/devfresher/express-file-wizardry/discussions).

Thank you for contributing!
