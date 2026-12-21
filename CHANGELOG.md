# Changelog

## [0.3.0](https://github.com/NYCU-WinLab/portal/compare/v0.2.0...v0.3.0) (2026-12-21)


### Features

* **chat:** let the lab app download chat files with its token ([#811](https://github.com/NYCU-WinLab/portal/issues/811)) ([f95f75b](https://github.com/NYCU-WinLab/portal/commit/f95f75be2189aa5ca0bffa9f0e84f6825d586600))
* **chat:** let the lab app's token stream chat files to /api/chat/upload ([#814](https://github.com/NYCU-WinLab/portal/issues/814)) ([816b5e0](https://github.com/NYCU-WinLab/portal/commit/816b5e007c8d29d0cc6c492847bc969002113b2c)), closes [#812](https://github.com/NYCU-WinLab/portal/issues/812)
* **chat:** show the matching excerpt in the cloud file picker ([#807](https://github.com/NYCU-WinLab/portal/issues/807)) ([d0d6e15](https://github.com/NYCU-WinLab/portal/commit/d0d6e15fe6c254c79ef407f3008910ffb3b553d2))
* **cloud:** cap the cloud at 1.5 TiB ([#805](https://github.com/NYCU-WinLab/portal/issues/805)) ([62163f7](https://github.com/NYCU-WinLab/portal/commit/62163f70374435c0700cddf3f8e85fdc3371f943))
* **cloud:** retry failed and timeout text reads with backoff ([#808](https://github.com/NYCU-WinLab/portal/issues/808)) ([19eb34e](https://github.com/NYCU-WinLab/portal/commit/19eb34e49edaeb8d83130fe2323faa6592df2332))
* **push:** badge-only push to the member's iPhones when they read elsewhere ([#803](https://github.com/NYCU-WinLab/portal/issues/803)) ([b53d3e3](https://github.com/NYCU-WinLab/portal/commit/b53d3e3f77a9a5e2b1f99f9821d509d4dcc487da)), closes [#801](https://github.com/NYCU-WinLab/portal/issues/801)
* **push:** chat pushes to the app carry a category, mutable-content and the message ([#817](https://github.com/NYCU-WinLab/portal/issues/817)) ([c94f3b3](https://github.com/NYCU-WinLab/portal/commit/c94f3b38363a242f9768481b194b1dac858218da)), closes [#816](https://github.com/NYCU-WinLab/portal/issues/816)


### Bug Fixes

* **bulletin:** an announcement always has an author ([#813](https://github.com/NYCU-WinLab/portal/issues/813)) ([08b565b](https://github.com/NYCU-WinLab/portal/commit/08b565b49af5c5d58548cb542922d2d9055fba59))
* **cloud:** limit the pdftotext child's memory ([#806](https://github.com/NYCU-WinLab/portal/issues/806)) ([62b21c9](https://github.com/NYCU-WinLab/portal/commit/62b21c9f2f0b613cb1c1b1f57e4d34f83050b291))
* **files:** keep open transfers through a short storage stall ([#819](https://github.com/NYCU-WinLab/portal/issues/819)) ([ea5a99d](https://github.com/NYCU-WinLab/portal/commit/ea5a99d7d0720d936aeab85f588f002eca1b7a7c)), closes [#818](https://github.com/NYCU-WinLab/portal/issues/818)
* **files:** trash a drive MOVE overwrite target in the move's own transaction ([#823](https://github.com/NYCU-WinLab/portal/issues/823)) ([e336390](https://github.com/NYCU-WinLab/portal/commit/e336390ad67cc2d4f4bd33c1dad0e783776dedcc))
* **proxy:** let the lab app's token reach /chat/files ([#822](https://github.com/NYCU-WinLab/portal/issues/822)) ([ebaba79](https://github.com/NYCU-WinLab/portal/commit/ebaba79bd734443d9913dce62c167783e0f83a6c))
* **ssh-keys:** answer with the last good list while Keycloak gives no answer ([#815](https://github.com/NYCU-WinLab/portal/issues/815)) ([a42330f](https://github.com/NYCU-WinLab/portal/commit/a42330f920e646db65601d8f6be1e619fb052a04))


### Performance Improvements

* **cloud:** drop the unused texts trigram index ([#809](https://github.com/NYCU-WinLab/portal/issues/809)) ([28e793f](https://github.com/NYCU-WinLab/portal/commit/28e793f54c015be3f9a5c260ba6b2818d0120cb6))

## [0.2.0](https://github.com/NYCU-WinLab/portal/compare/v0.1.0...v0.2.0) (2026-12-21)


### ⚠ BREAKING CHANGES

* **mcp:** MCP calls to the 58 confirm tools without a confirm code, and MCP calls with unlisted arguments, are refused.

### Features

* **mcp:** server-side confirm on destructive tools, strict arguments, SemVer version ([#795](https://github.com/NYCU-WinLab/portal/issues/795)) ([999176e](https://github.com/NYCU-WinLab/portal/commit/999176e4c26fcddbfd5de72615c41f4bf4abf021))


### Bug Fixes

* **developers:** offline access only for the application that posts recordings ([#794](https://github.com/NYCU-WinLab/portal/issues/794)) ([aaaf4f6](https://github.com/NYCU-WinLab/portal/commit/aaaf4f6419487571d922f4cec80b229983900236))
