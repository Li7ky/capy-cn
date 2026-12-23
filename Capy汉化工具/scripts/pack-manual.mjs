// Manual portable build: copy the extracted Electron runtime, place our app in resources/app,
// rename the executable and patch icon + version metadata with resedit (no network, no extract-zip).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Data, NtExecutable, NtExecutableResource, Resource } from 'resedit';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const outRoot = path.resolve(root, '..', 'release');
const outDir = path.join(outRoot, 'Capy汉化工具');
const srcDist = path.join(root, 'node_modules', 'electron', 'dist');
const EXE = 'Capy汉化工具.exe';

if (!fs.existsSync(path.join(srcDist, 'electron.exe'))) throw new Error('Electron dist not found: ' + srcDist);
fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });
fs.cpSync(srcDist, outDir, { recursive: true });

fs.renameSync(path.join(outDir, 'electron.exe'), path.join(outDir, EXE));
fs.rmSync(path.join(outDir, 'resources', 'default_app.asar'), { force: true });

const appDir = path.join(outDir, 'resources', 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.cpSync(path.join(root, 'src'), path.join(appDir, 'src'), { recursive: true });
fs.writeFileSync(path.join(appDir, 'package.json'), JSON.stringify({
  name: 'capy-zh-studio',
  productName: 'Capy汉化工具',
  version: '1.0.0',
  description: 'Capy 桌面端一键汉化工具（中文界面 / 可还原 / 词典可扩展）',
  main: 'src/main.cjs',
  private: true,
  author: 'Capy 汉化工具',
  license: 'MIT'
}, null, 2), 'utf8');

// Executable icon + version metadata
const exePath = path.join(outDir, EXE);
const exe = NtExecutable.from(fs.readFileSync(exePath));
const res = NtExecutableResource.from(exe);
const iconGroups = Resource.IconGroupEntry.fromEntries(res.entries);
if (iconGroups.length >= 1) {
  const iconFile = Data.IconFile.from(fs.readFileSync(path.join(root, 'src', 'assets', 'icon.ico')));
  Resource.IconGroupEntry.replaceIconsForResource(res.entries, iconGroups[0].id, iconGroups[0].lang, iconFile.icons.map((i) => i.data));
}
const versionInfo = Resource.VersionInfo.fromEntries(res.entries);
if (versionInfo.length === 1) {
  const langInfo = versionInfo[0].getAllLanguagesForStringValues();
  versionInfo[0].setFileVersion(1, 0, 0, 0);
  versionInfo[0].setProductVersion(1, 0, 0, 0);
  if (langInfo.length) {
    versionInfo[0].setStringValues(langInfo[0], {
      CompanyName: 'Capy 汉化工具',
      FileDescription: 'Capy 桌面端一键汉化工具',
      FileVersion: '1.0.0',
      InternalName: 'CapyZhStudio',
      LegalCopyright: 'MIT License',
      OriginalFilename: EXE,
      ProductName: 'Capy 汉化工具',
      ProductVersion: '1.0.0'
    });
  }
  versionInfo[0].outputToResourceEntries(res.entries);
}
res.outputResource(exe);
fs.writeFileSync(exePath, Buffer.from(exe.generate()));

console.log('BUILT:', outDir);
console.log('exe:', exePath, fs.statSync(exePath).size, 'bytes');
