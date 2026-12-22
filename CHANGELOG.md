# Changelog

## [0.4.0](https://github.com/NYCU-WinLab/portal/compare/v0.3.0...v0.4.0) (2026-12-22)


### ⚠ BREAKING CHANGES

* **door:** drop the retired LED panel, the door only speaks ([#845](https://github.com/NYCU-WinLab/portal/issues/845))

### Features

* **bento:** show until when an order takes lines ([#830](https://github.com/NYCU-WinLab/portal/issues/830)) ([3559e61](https://github.com/NYCU-WinLab/portal/commit/3559e612c4321b6f2ffb174b8288bb907c0c6d0e))
* **door:** drop the retired LED panel, the door only speaks ([#845](https://github.com/NYCU-WinLab/portal/issues/845)) ([073a864](https://github.com/NYCU-WinLab/portal/commit/073a864efaaf985155f8d87943ea0c894eda9923))
* **keys:** let a member register their own SSH CA ([#839](https://github.com/NYCU-WinLab/portal/issues/839)) ([a67ba76](https://github.com/NYCU-WinLab/portal/commit/a67ba763adf82295600011fff851f3d7c7f0604b))
* **keys:** let a member's agent get its own short SSH certificate ([#829](https://github.com/NYCU-WinLab/portal/issues/829)) ([dc9eef1](https://github.com/NYCU-WinLab/portal/commit/dc9eef12c31746fc6f05eb8af29d5700a1a361c6))
* **keys:** state a CA's longest take-back time and offer only services that read it ([#842](https://github.com/NYCU-WinLab/portal/issues/842)) ([90b7d64](https://github.com/NYCU-WinLab/portal/commit/90b7d643ee287afba4ec08dafbd8046d2caf5d6a))
* **keys:** take PGP, PEM and SSH2 public keys ([#836](https://github.com/NYCU-WinLab/portal/issues/836)) ([b34d688](https://github.com/NYCU-WinLab/portal/commit/b34d6881e22e41704a9cf34ed2c017666441d6f7))
* **keys:** tell a service which agent a handle names now ([#840](https://github.com/NYCU-WinLab/portal/issues/840)) ([d3e72d1](https://github.com/NYCU-WinLab/portal/commit/d3e72d12c0a23499c3e6a4fa50ecb6ea15be1a2e))
* **music:** controls answer at once, and the volume is a slider ([#850](https://github.com/NYCU-WinLab/portal/issues/850)) ([3725a7a](https://github.com/NYCU-WinLab/portal/commit/3725a7a1e494ea5d8f0f49564049a3a9f1c45891))
* **music:** the player is a full-width footer on desktop, and gone while nothing plays ([#844](https://github.com/NYCU-WinLab/portal/issues/844)) ([edf7be7](https://github.com/NYCU-WinLab/portal/commit/edf7be7ef30cbaeeba6de814fe1b4cd9151490af))
* **push:** send WidgetKit pushes when what the app's widgets show changes ([#831](https://github.com/NYCU-WinLab/portal/issues/831)) ([bb5952c](https://github.com/NYCU-WinLab/portal/commit/bb5952ceccde8745ecc90c87579ba85b484010bc))
* **shell:** a line under the header on full-window pages that meets the side dividers ([#849](https://github.com/NYCU-WinLab/portal/issues/849)) ([cd23b0e](https://github.com/NYCU-WinLab/portal/commit/cd23b0e3960e639ec62a0336b43769ff22c96621))


### Bug Fixes

* **avatars:** answer 204, not 404, for a member without a picture ([#837](https://github.com/NYCU-WinLab/portal/issues/837)) ([e24b9b0](https://github.com/NYCU-WinLab/portal/commit/e24b9b0af68dbf94fb7d4235379407986538c1d8)), closes [#835](https://github.com/NYCU-WinLab/portal/issues/835)
* **door:** keep today's meeting reminder clip on the day of the meeting ([#824](https://github.com/NYCU-WinLab/portal/issues/824)) ([fd24f66](https://github.com/NYCU-WinLab/portal/commit/fd24f66c76e0742205efdfca635ed619986941c7))
* **lists:** no divider under the last row, and 16px between it and the player ([#851](https://github.com/NYCU-WinLab/portal/issues/851)) ([259ed1d](https://github.com/NYCU-WinLab/portal/commit/259ed1d3a5a9ec7961f00101f35173cc929fdf37))
* **mcp:** let connected clients accept output fields added later ([#834](https://github.com/NYCU-WinLab/portal/issues/834)) ([8da2330](https://github.com/NYCU-WinLab/portal/commit/8da233080f8947c8ffd4eb0ebfa99e6b55f797f2)), closes [#832](https://github.com/NYCU-WinLab/portal/issues/832)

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
