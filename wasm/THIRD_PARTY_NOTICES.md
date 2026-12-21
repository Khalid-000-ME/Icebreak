# Third-party code in `wasm/`

The files in this folder are compiled contracts by other projects, included **unmodified** so the deployment
can be reproduced. They are not covered by this repository's MIT license; each keeps its own license.
Their SHA-256 hashes are in [SHA256SUMS](SHA256SUMS), and `npm run verify` checks the deployed contracts
against them.

## Blend v2: MIT

Files: `blend_pool.wasm`, `blend_pool_factory.wasm`, `blend_backstop.wasm`, `blend_emitter.wasm`.
Source: https://github.com/blend-capital/blend-contracts-v2

```
MIT License

Copyright (c) 2026 Blend

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Comet: GNU AGPL-3.0

File: `comet.wasm`, the weighted BLND:USDC pool used as Blend's backstop LP token.
License: GNU Affero General Public License, version 3. Full text: [LICENSE-AGPL-3.0.txt](LICENSE-AGPL-3.0.txt)
(from https://www.gnu.org/licenses/agpl-3.0.txt).

**Corresponding source:** https://github.com/CometDEX/comet-contracts-v1 . This binary is distributed
unmodified, as shipped by Blend for its backstop, and is used only as a separate contract on-chain; RWA Guard's
own code calls it but does not include or link its source.
