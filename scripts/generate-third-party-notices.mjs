// Writes THIRD-PARTY-NOTICES.md: every npm, cargo and Python package the app is built from, with its version,
// licence and project link, read from the lockfiles and the installed Python environment.
//
//   node scripts/generate-third-party-notices.mjs [--python <path to python>]
//
// The Python list comes from the environment that has requirements.txt installed (default: `python3`).
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const pythonArg = process.argv.indexOf('--python');
const python = pythonArg > -1 ? process.argv[pythonArg + 1] : 'python3';

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, ...options });
  if (result.status !== 0) throw new Error(`${command} ${args.join(' ')} failed: ${String(result.stderr).slice(0, 300)}`);
  return result.stdout;
}

const clean = value => String(value ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
const sortRows = rows => rows.sort((a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version));

function npmRows() {
  const lock = JSON.parse(fs.readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
  const rows = [];
  for (const [location, info] of Object.entries(lock.packages)) {
    if (!location.startsWith('node_modules/')) continue;
    const name = location.split('node_modules/').pop();
    rows.push({ name, version: info.version, license: clean(info.license) || 'not declared', link: `https://www.npmjs.com/package/${name}` });
  }
  return sortRows(rows);
}

function cargoRows() {
  const metadata = JSON.parse(run('cargo', ['metadata', '--format-version', '1', '--locked', '--manifest-path', path.join(root, 'src-tauri', 'Cargo.toml')]));
  const rows = [];
  for (const pkg of metadata.packages) {
    // The app itself and its own path crates are first-party. A crate kept under src-tauri/vendor/ is
    // somebody else's (tauri, fluidaudio-rs) and is listed like any other.
    const vendored = pkg.manifest_path.split(path.sep).join('/').includes('/src-tauri/vendor/');
    if (pkg.name === 'officekit' || (!pkg.source && !vendored)) continue;
    rows.push({ name: pkg.name, version: pkg.version, license: clean(pkg.license) || (pkg.license_file ? 'see licence file' : 'not declared'), link: clean(pkg.repository) || `https://crates.io/crates/${pkg.name}` });
  }
  return sortRows(rows);
}

const PYTHON_READER = `
import json, importlib.metadata as m
rows = []
for d in m.distributions():
    md = d.metadata
    lic = md.get("License-Expression") or ""
    if not lic:
        raw = md.get("License") or ""
        lic = raw if 0 < len(raw) < 80 and "\\n" not in raw else ""
    if not lic:
        lic = "; ".join(c.split("::")[-1].strip() for c in (md.get_all("Classifier") or []) if c.startswith("License ::")) or "not declared"
    link = md.get("Home-page") or ""
    if not link:
        for u in md.get_all("Project-URL") or []:
            link = u.split(",", 1)[-1].strip()
            break
    rows.append({"name": md["Name"], "version": d.version, "license": lic, "link": link or "https://pypi.org/project/" + md["Name"]})
print(json.dumps(rows))
`;

function pythonRows() {
  const rows = JSON.parse(run(python, ['-I', '-c', PYTHON_READER]));
  return sortRows(rows.map(row => ({ ...row, license: clean(row.license), link: clean(row.link) })));
}

function table(title, rows) {
  const lines = [`## ${title} (${rows.length})`, '', '| Package | Version | Licence | Project |', '|---|---|---|---|'];
  for (const row of rows) lines.push(`| ${clean(row.name)} | ${clean(row.version)} | ${row.license} | ${row.link} |`);
  return lines.join('\n');
}

const sections = [
  ['npm packages (build tools and bundled UI assets)', npmRows()],
  ['Rust crates', cargoRows()],
  ['Python packages (local API and sidecar)', pythonRows()],
];

// Speech models are not packages in a lockfile, so their notices are written here. The model
// files are downloaded by the user from the pinned Hugging Face and GitHub commits in
// src-tauri/src/model_manifests.rs, tinyasr_packs.rs and lib.rs; the app contains only Silero VAD.
// The two licence texts below are verbatim. Change them only from their sources.
const OPENMDW_1_1 = `OpenMDW License Agreement, version 1.1 (OpenMDW-1.1)
By exercising rights granted to you under this agreement, you accept and agree to its terms.
As used in this agreement, "Model Materials" means the materials provided to you under this agreement, consisting of: (1) one or more machine learning models (including architecture and parameters); and (2) all related artifacts (including associated data, documentation and software) that are provided to you hereunder.
Subject to your compliance with this agreement, permission is hereby granted, free of charge, to deal in the Model Materials without restriction, including under all copyright, patent, database, and trade secret rights included or embodied therein.
If you distribute any portion of the Model Materials, you shall retain in your distribution (1) a copy of this agreement, and (2) all copyright notices and other notices of origin included in the Model Materials that are applicable to your distribution.
If you file, maintain, or voluntarily participate in a lawsuit against any person or entity asserting that the Model Materials directly or indirectly infringe any patent or copyright, then all rights and grants made to you hereunder are terminated, unless that lawsuit was in response to a corresponding lawsuit first brought against you.
This agreement does not impose any restrictions or obligations with respect to any use, modification, or sharing of any outputs generated by using the Model Materials.
THE MODEL MATERIALS ARE PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE, TITLE, NONINFRINGEMENT, ACCURACY, OR THE ABSENCE OF LATENT OR OTHER DEFECTS OR ERRORS, WHETHER OR NOT DISCOVERABLE, ALL TO THE GREATEST EXTENT PERMISSIBLE UNDER APPLICABLE LAW.
YOU ARE SOLELY RESPONSIBLE FOR (1) CLEARING RIGHTS OF OTHER PERSONS THAT MAY APPLY TO THE MODEL MATERIALS OR ANY USE THEREOF, INCLUDING WITHOUT LIMITATION ANY PERSON'S COPYRIGHTS OR OTHER RIGHTS INCLUDED OR EMBODIED IN THE MODEL MATERIALS; (2) OBTAINING ANY NECESSARY CONSENTS, PERMISSIONS OR OTHER RIGHTS REQUIRED FOR ANY USE OF THE MODEL MATERIALS; OR (3) PERFORMING ANY DUE DILIGENCE OR UNDERTAKING ANY OTHER INVESTIGATIONS INTO THE MODEL MATERIALS OR ANYTHING INCORPORATED OR EMBODIED THEREIN.
IN NO EVENT SHALL THE PROVIDERS OF THE MODEL MATERIALS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE MODEL MATERIALS, THE USE THEREOF OR OTHER DEALINGS THEREIN.`;

const FUNASR_MODEL_LICENSE_1_1 = `FunASR Model Open Source License Agreement

Version: 1.1
Terms revised on 2024-11-20. This date does not set an expiration date for the license.

Copyright (C) 2023 Alibaba Group. All rights reserved.

Thank you for choosing the FunASR open-source model. The FunASR open-source model includes a range of free and open industrial models for you to use, modify, share, and learn from.

To ensure better community collaboration, we have established the following agreement, and we hope you will read and comply with its terms.
Definitions

In this agreement, [FunASR Software] refers to FunASR open-source model weights and their derivatives, including finetuned models; [You] refers to individuals or organizations using, modifying, sharing, and learning from [FunASR Software].

2 License and Restrictions

2.1 License

You are free to use, copy, modify, and share [FunASR Software] under the terms of this agreement.

2.2 Restrictions

When using, copying, modifying, and sharing [FunASR Software], you must attribute the source and author information and retain relevant model names in [FunASR Software].

3 Responsibility and Risk

[FunASR Software] is provided for reference and learning purposes only, and Alibaba Group assumes no responsibility for any direct or indirect losses resulting from your use or modification of [FunASR Software]. You should assume all risks associated with using and modifying [FunASR Software].

4 Community Conduct Guidelines

4.1 Encouraged Behavior

The community welcomes developers and users to engage in discussions about [FunASR Software]. Participants are encouraged to interact in a friendly, polite, and respectful manner to foster constructive discussion and collaboration.

4.2 Prohibited Behavior

Individual or organizational users shall not engage in unjustified denigration, malicious smearing, or baseless insults against [FunASR Software]. Such behavior is considered a violation of the spirit of community cooperation. If a user is found to be engaging in the prohibited behavior mentioned above, it will be considered an automatic forfeiture of all licenses under this agreement.

5 Termination

If you violate any terms of this agreement, your license will automatically terminate, and you must cease using, copying, modifying, and sharing [FunASR Software].

6 Revisions

This agreement may be updated and revised occasionally. The revised agreement will be published in the official repository of [FunASR Software] and will take effect automatically. Continuing to use, copy, modify, and share [FunASR Software] indicates your acceptance of the revised agreement.

7 Miscellaneous

This agreement is governed by the laws of [Country/Region]. If any provision is deemed illegal, invalid, or unenforceable, that provision shall be considered severed from this agreement, and the remaining provisions shall continue to be valid and binding.

If you have any questions or comments regarding this agreement, please contact us.

Copyright © 2023 Alibaba Group. All rights reserved.


FunASR 模型开源协议

版本号：1.1
本版条款修订于 2024-11-20。该日期不代表许可到期日。

版权所有 (C) 2023 阿里巴巴集团。保留所有权利。

感谢您选择 FunASR 开源模型。FunASR 开源模型包含一系列免费且开源的工业模型，让大家可以使用、修改、分享和学习该模型。

为了保证更好的社区合作，我们制定了以下协议，希望您仔细阅读并遵守本协议。

1 定义

本协议中，[FunASR 软件]指 FunASR 开源模型权重及其衍生品，包括 Finetune 后的模型；[您]指使用、修改、分享和学习[FunASR 软件]的个人或组织。

2 许可和限制

2.1 许可

您可以在遵守本协议的前提下，自由地使用、复制、修改和分享[FunASR 软件]。

2.2 限制

您在使用、复制、修改和分享[FunASR 软件]时，必须注明出处以及作者信息，并保留[FunASR 软件]中相关模型名称。

3 责任和风险承担

[FunASR 软件]仅作为参考和学习使用，不对您使用或修改[FunASR 软件]造成的任何直接或间接损失承担任何责任。您对[FunASR 软件]的使用和修改应该自行承担风险。

4 社区行为准则

4.1 欢迎交流

社区欢迎开发者与用户对[FunASR 软件]进行交流讨论。交流中请注意保持友好、礼貌和文明，以促进建设性的讨论和合作。

4.2 禁止行为

个人或组织用户不得对[FunASR 软件]进行无端诋毁、恶意抹黑或凭空谩骂。此类行为被视为违反社区合作精神。如被认定从事上述禁止行为，将视为自动放弃本协议下的所有许可。

5 终止

如果您违反本协议的任何条款，您的许可将自动终止，您必须停止使用、复制、修改和分享[FunASR 软件]。

6 修订

本协议可能会不时更新和修订。修订后的协议将在[FunASR 软件]官方仓库发布，并自动生效。如果您继续使用、复制、修改和分享[FunASR 软件]，即表示您同意修订后的协议。

7 其他规定

本协议受到[国家/地区] 的法律管辖。如果任何条款被裁定为不合法、无效或无法执行，则该条款应被视为从本协议中删除，而其余条款应继续有效并具有约束力。

如果您对本协议有任何问题或意见，请联系我们。

版权所有 © 2023 阿里巴巴集团。保留所有权利。`;

const SILERO_VAD_MIT = `MIT License

Copyright (c) 2020-present Silero Team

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
SOFTWARE.`;

const quoted = text => text.split('\n').map(line => (line ? `> ${line}` : '>')).join('\n');

const speechModels = `## Speech models (downloaded on demand)

OfficeKit does not contain these models. When a user chooses one, the app downloads it to that Mac from the
maker's or converter's Hugging Face or GitHub repository. Each model keeps its own licence.

| Model | By | Licence | Source | Files |
|---|---|---|---|---|
| Whisper (Tiny, Base, Small, Medium, Large v3, Large v3 Turbo) | OpenAI | MIT | https://github.com/openai/whisper | https://huggingface.co/ggerganov/whisper.cpp |
| Parakeet TDT 0.6b v2 and v3, Parakeet CTC 110m (dictionary words) | NVIDIA | CC-BY-4.0 | https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3 | https://huggingface.co/FluidInference |
| Parakeet Unified English 0.6b | NVIDIA | NVIDIA Open Model License | https://huggingface.co/nvidia/parakeet-unified-en-0.6b | https://huggingface.co/FluidInference/parakeet-unified-en-0.6b-coreml |
| Nemotron 3.5 ASR Streaming 0.6b | NVIDIA | OpenMDW-1.1 | https://huggingface.co/nvidia/nemotron-3.5-asr-streaming-0.6b | https://huggingface.co/FluidInference/Nemotron-3.5-ASR-Streaming-Multilingual-0.6b-CoreML |
| SenseVoiceSmall | FunAudioLLM / FunASR, Alibaba Group | FunASR Model Open Source License Agreement v1.1 | https://huggingface.co/FunAudioLLM/SenseVoiceSmall | https://huggingface.co/FluidInference/sensevoice-small-coreml |
| Qwen3-ASR 0.6B | Alibaba Cloud (Qwen) | Apache-2.0 | https://huggingface.co/Qwen/Qwen3-ASR-0.6B | https://huggingface.co/FluidInference/qwen3-asr-0.6b-coreml |
| TinyASR | dkaraush | Apache-2.0 | https://github.com/dkaraush/tinyasr | https://github.com/dkaraush/tinyasr/tree/c2e03f26442ab2e4b9e14c3919a85eede2f86d84/models |

The Core ML conversions are by FluidInference. The models run through FluidAudio (Apache-2.0,
https://github.com/FluidInference/FluidAudio); the Qwen3 decoder sources kept in
\`src-tauri/vendor/fluidaudio-rs/swift/Qwen3Asr/\` are from FluidAudio 0.14.8 under the same licence.

### Silero VAD (MIT), inside the app

TinyASR finds speech in sound with Silero VAD (https://github.com/snakers4/silero-vad), the one model file that
is built into OfficeKit.

${quoted(SILERO_VAD_MIT)}

### Parakeet (CC-BY-4.0)

"Parakeet" is by NVIDIA, used under CC-BY-4.0 (https://creativecommons.org/licenses/by/4.0/). The files are
FluidInference's Core ML conversions of NVIDIA's models.

### Parakeet Unified English (NVIDIA Open Model License)

Licensed by NVIDIA Corporation under the NVIDIA Open Model License.

The agreement: https://www.nvidia.com/en-us/agreements/enterprise-software/nvidia-open-model-license/

### SenseVoiceSmall (FunASR Model Open Source License Agreement v1.1)

SenseVoiceSmall by FunAudioLLM / FunASR, Alibaba Group. Original model:
https://huggingface.co/FunAudioLLM/SenseVoiceSmall. Licence and the makers' note on commercial use:
https://github.com/QwenAudio/SenseVoice/blob/995f3f014d60436dd3f0272b1cad4daa6a46d35c/MODEL_LICENSE.md.
The files are FluidInference's Core ML conversion, with an 8-bit encoder.

${quoted(FUNASR_MODEL_LICENSE_1_1)}

### Nemotron 3.5 ASR Streaming (OpenMDW-1.1)

Nemotron 3.5 ASR Streaming 0.6b by NVIDIA Corporation, under the OpenMDW License Agreement, version 1.1
(https://openmdw.ai/license/1-1/). The files are FluidInference's Core ML conversion.

${quoted(OPENMDW_1_1)}
`;

const header = `# Third-party notices

OfficeKit is licensed under GPL-3.0-only (see [LICENSE](LICENSE)). It is built from the open-source packages below.
Each package keeps its own licence and copyright; the licence names are as declared by the package.
This file is generated by \`node scripts/generate-third-party-notices.mjs\` from the lockfiles and the pinned
Python environment. Do not edit it by hand.

- **MPL-2.0** packages are file-level copyleft. Their source is available from the project links below.
- **PyInstaller** is GPLv2 with a bootloader exception that permits bundling non-GPL and GPL-compatible apps.
- **Speech models** are downloaded on demand, by the user, from Hugging Face or GitHub. Only Silero VAD is inside the app.
  Their makers, licences and notices are under "Speech models" at the end of this file.
- **Weather** in the launcher comes from MET Norway (https://www.met.no), used under CC-BY-4.0.
`;

fs.writeFileSync(path.join(root, 'THIRD-PARTY-NOTICES.md'), `${header}\n${sections.map(([title, rows]) => table(title, rows)).join('\n\n')}\n\n${speechModels}`);
console.log(sections.map(([title, rows]) => `${rows.length} ${title}`).join('\n'));
