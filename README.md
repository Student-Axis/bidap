# bidap

비밀 답

비답

## Version tracking

- Current app version starts at `v0.0.1`.
- Use `npm run deploy` for production deployment builds.
- Each successful deploy build automatically bumps the patch version:
  `0.0.1 -> 0.0.2 -> 0.0.3`.
- The deploy script updates `package.json`, `package-lock.json`,
  `lib/version.ts`, and `public/sw.js`. If build verification fails, those
  files are restored.
