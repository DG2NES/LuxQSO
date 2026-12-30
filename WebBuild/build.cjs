const fs = require("node:fs");
const path = require("node:path");
const esbuild = require("esbuild");
const crypto = require("node:crypto");
process.chdir(__dirname);
const dir = "../firmware/.pio/build/supermini/";
const framework = path.join(process.env.PLATFORMIO_PACKAGES_DIR ||
  path.join(require("os").homedir(),".platformio/packages"),"framework-arduinoespressif32");
const pieces = [
  [0,dir+"bootloader.bin",0x8000],
  [0x8000,dir+"partitions.bin",0x9000],
  [0xe000,framework+"/tools/partitions/boot_app0.bin",0x10000],
  [0x10000,dir+"firmware.bin",0x150000]
];
const images = pieces.map(([address,file,end])=>{
  const buf=fs.readFileSync(file);
  if (!buf.length || address+buf.length>end) throw Error(file);
  console.log(address.toString(16),buf.length,crypto.createHash('sha256').update(buf).digest('hex'));
  return {address,base64:buf.toString("base64")};
});
// Espressif supplies binary strings. Expose the binary MD5 path without converting bytes to UTF-8.
const lib=fs.readFileSync(require.resolve("blueimp-md5"),"utf8");
const binary=lib.replace("return rstrMD5(str2rstrUTF8(s))","return rstrMD5(s)");
if(binary===lib) throw Error("MD5 dependency changed");
const bundle = esbuild.buildSync({
  absWorkingDir:__dirname,stdin:{contents:fs.readFileSync("app.js","utf8").replace('import md5 from "blueimp-md5";',()=> "const md5 = (()=>{const module={exports:{}};"+binary+"\nreturn module.exports;})();"),resolveDir:__dirname},bundle:true,write:false,platform:"browser",
  format:"iife",target:"chrome100",minify:true,legalComments:"inline",
  define:{IMAGES:JSON.stringify(images)}
}).outputFiles[0].text;
let notices="";
for(const name of ["esptool-js","blueimp-md5","atob-lite","tslib","pako"]){
  const folder="node_modules/"+name+"/";
  const license=fs.readdirSync(folder).find(n=>/^LICENSE(\.|$)/.test(n));
  notices+=name+"\n"+fs.readFileSync(folder+license,"utf8")+"\n";
}
const html=fs.readFileSync("index.html","utf8")
  .replace("<!--BUNDLE-->",()=>"<script>"+bundle.replace(/<\/script/gi,"<\\/script")+"</script>")
  .replace("<!--LICENSES-->",()=>notices.replaceAll("&","&amp;").replaceAll("<","&lt;"));
fs.writeFileSync("../LuxQSO-USB.html",html);
