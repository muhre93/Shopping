// Lægger appens egne native-filer ind i det Capacitor-genererede android/-projekt.
import fs from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const A = path.join(root, 'android');
const app = path.join(A, 'app');
const src = path.join(root, 'native/android/java/dk/uhre/shopping');
const pkgDir = path.join(app, 'src/main/java/dk/uhre/shopping');
const read = p => fs.readFile(p, 'utf8');
const must = (s, re, what) => { if (!re.test(s)) throw new Error('Fandt ikke ' + what); };

// Java-kilder, ikoner, google-services.json, ur-modul
await fs.mkdir(pkgDir, { recursive: true });
for (const f of await fs.readdir(src)) await fs.cp(path.join(src, f), path.join(pkgDir, f));
await fs.cp(path.join(root, 'native/android/res'), path.join(app, 'src/main/res'), { recursive: true });
await fs.cp(path.join(root, 'native/google-services.json'), path.join(app, 'google-services.json'));
await fs.rm(path.join(A, 'wear'), { recursive: true, force: true });
await fs.cp(path.join(root, 'native/wear'), path.join(A, 'wear'), { recursive: true });

// settings.gradle
let settings = await read(path.join(A, 'settings.gradle'));
if (!settings.includes("':wear'")) settings += "\ninclude ':wear'\n";
await fs.writeFile(path.join(A, 'settings.gradle'), settings);

// variables.gradle – Google-login i capacitor-firebase
let vars = await read(path.join(A, 'variables.gradle'));
if (!vars.includes('rgcfaIncludeGoogle')) vars = vars.replace(/ext\s*\{/, 'ext {\n    rgcfaIncludeGoogle = true');
await fs.writeFile(path.join(A, 'variables.gradle'), vars);

// app/build.gradle – signering, version, afhængigheder
let g = await read(path.join(app, 'build.gradle'));
must(g, /buildTypes\s*\{\s*release\s*\{/, 'buildTypes.release');
g = g.replace(/buildTypes\s*\{\s*release\s*\{/, 'buildTypes {\n        debug { signingConfig signingConfigs.release }\n        release {\n            signingConfig signingConfigs.release');
g = g.replace(/versionCode\s+\d+/, "versionCode ((System.getenv('GITHUB_RUN_NUMBER') ?: '1') as int)");
g = g.replace(/versionName\s+"[^"]*"/, "versionName \"1.${System.getenv('GITHUB_RUN_NUMBER') ?: '1'}\"");
g = g.replace(/android\s*\{/, `def ksProps = new Properties()
def ksFile = rootProject.file('../native/keystore.properties')
if (ksFile.exists()) ksFile.withInputStream { ksProps.load(it) }

android {
    signingConfigs {
        release {
            storeFile rootProject.file('../native/shopping.jks')
            storePassword ksProps['password']
            keyAlias 'shopping'
            keyPassword ksProps['password']
        }
    }`);
must(g, /\ndependencies\s*\{/, 'dependencies');
g = g.replace(/\ndependencies\s*\{/, `
dependencies {
    implementation 'com.google.android.gms:play-services-location:21.3.0'
    implementation 'com.google.android.gms:play-services-wearable:18.2.0'
    implementation 'androidx.work:work-runtime:2.9.1'`);
await fs.writeFile(path.join(app, 'build.gradle'), g);

// AndroidManifest.xml
const mp = path.join(app, 'src/main/AndroidManifest.xml');
let m = await read(mp);
const perms = ['ACCESS_FINE_LOCATION', 'ACCESS_COARSE_LOCATION', 'ACCESS_BACKGROUND_LOCATION', 'POST_NOTIFICATIONS',
  'RECEIVE_BOOT_COMPLETED', 'REQUEST_IGNORE_BATTERY_OPTIMIZATIONS', 'RECORD_AUDIO', 'VIBRATE']
  .filter(p => !m.includes(`android.permission.${p}"`))
  .map(p => `    <uses-permission android:name="android.permission.${p}" />`).join('\n');
const queries = `    <queries>
        <intent><action android:name="android.speech.RecognitionService" /></intent>
    </queries>`;
const receivers = `<receiver android:name=".GeofenceReceiver" android:exported="false" />
        <receiver android:name=".ActionReceiver" android:exported="false" />
        <receiver android:name=".BootReceiver" android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>
    </application>`;
must(m, /<\/application>/, '</application>');
m = m.replace('</application>', receivers);
m = m.replace('</manifest>', `${perms}\n${m.includes('<queries>') ? '' : queries}\n</manifest>`);
await fs.writeFile(mp, m);
must(await read(path.join(app, 'src/main/res/xml/file_paths.xml')), /<cache-path[^>]*path="\."/, 'cache-path i file_paths.xml (bruges til at åbne/dele bilag)');
must(m, /\.fileprovider/, 'FileProvider');
console.log('android patchet');
