const assert=require("node:assert/strict");
const fs=require("fs"), vm=require("vm"), crypto=require("crypto"), zlib=require("zlib");
process.chdir(__dirname);
const html=fs.readFileSync("../LuxQSO-USB.html","utf8");
const code=html.split("<script>")[1].split("</script>")[0];
const ui={};
function element(){
  return {
    append(){},checked:false,
    set innerHTML(s){scan(s)},
    get valueAsNumber(){return this.value===""?NaN:Number(this.value)}
  };
}
function scan(s){
  for(const tag of s.match(/<[^>]+ id="[^"]+"[^>]*>/g)||[]){
    const id=tag.match(/id="([^"]+)"/)[1];
    ui[id]=Object.assign(element(),{type:tag.match(/type="([^"]+)"/)?.[1],value:tag.match(/value="([^"]+)"/)?.[1]});
  }
}
scan(html.split("<script>")[0]);
let downloaded;
const URL={createObjectURL(blob){downloaded=blob;return "blob:test"},revokeObjectURL(){}};
const document={getElementById(id){assert(ui[id],id);return ui[id]},createElement:()=>Object.assign(element(),{click(){}})};
let settings="25000 10 90 0 700 100 1 8 8 0";
let input,legacy=false;
const fake={
  getInfo(){return {usbVendorId:0x303a,usbProductId:0x1001}},
  async open(){this.readable=new ReadableStream({start(c){input=c}})},
  writable:new WritableStream({write(bytes){
    const s=new TextDecoder().decode(bytes).trim();
    if(legacy){
      input.enqueue(new TextEncoder().encode("LFT1 ERR COMMAND\r\n"));
      return;
    }
    assert(/^LF2 (GET|TRY |SAVE |LEVEL)/.test(s));
    if(/TRY |SAVE /.test(s)) settings=s.split(" ").slice(2).join(" ");
    input.enqueue(new TextEncoder().encode("noise\r\nLF"));
    input.enqueue(new TextEncoder().encode(s.endsWith("LEVEL")?"2 LEVEL 150000 0\n":"2 CFG V0.1 "+settings+" 1 1 1\n"));
  }}),
  async close(){}
};
const context={document,Blob,URL,navigator:{serial:{requestPort:async()=>fake}},console,atob,btoa,TextDecoder,TextEncoder,Uint8Array,ArrayBuffer,setTimeout,clearTimeout,confirm:()=>true};
const exposed=code.replace(/await (\w+)\.main\(\)/,(_,name)=>"await hook("+name+")");
assert.notEqual(code,exposed);
let verified=[];
context.hook=async loader=>{
  loader.chip={CHIP_NAME:"ESP32-C3"};
  loader.getFlashSize=async()=>4096;
  loader.after=async()=>{};
  loader.transport.disconnect=async()=>{};
  let chunks=[],addr;
  loader.flashDeflBegin=async(u,c,a)=>{chunks=[];addr=a;return 1};
  loader.flashDeflBlock=async data=>chunks.push(Buffer.from(data));
  loader.flashMd5sum=async(address,size)=>{
    assert.equal(addr,address);
    const bytes=zlib.inflateSync(Buffer.concat(chunks));
    assert.equal(size,bytes.length);
    verified.push(addr);
    return crypto.createHash("md5").update(bytes).digest("hex");
  };
  loader.flashDeflFinish=loader.flashBegin=async()=>{};
};
vm.runInNewContext(exposed,context,{displayErrors:false});
(async()=>{
  assert(ui.save.disabled);
  await ui.flash.onclick();
  console.log(ui.notice.textContent,ui.log.textContent.slice(-150));
  assert.deepEqual(verified,[0,32768,57344,65536]);
  assert.equal(ui.progress.value,100);
  await ui.connect.onclick();
  assert.equal(ui.gain.valueAsNumber,0,ui.notice.textContent);
  ui.low.value=91;
  ui.low.oninput();
  assert(ui.save.disabled);
  ui.low.value=12;
  ui.gain.value=6;
  ui.gain.oninput();
  assert(!ui.save.disabled);
  await ui.try.onclick();
  assert.equal(settings,"25000 12 90 6 700 100 1 8 8 0");
  ui.tone.value=850;
  await ui.save.onclick();
  assert.equal(settings,"25000 12 90 6 850 100 1 8 8 0");
  ui.enabled.checked=true;
  ui.export.onclick();
  const profile=JSON.parse(await downloaded.text());
  assert.equal(profile.enabled,0);
  ui.reset.onclick();
  assert.equal(ui.gain.valueAsNumber,0);
  ui.file.files=[{text:async()=>JSON.stringify({...profile,enabled:1})}];
  await ui.file.onchange();
  assert(!ui.enabled.checked);
  assert.equal(ui.gain.valueAsNumber,6);
  ui.file.files=[{text:async()=>JSON.stringify({...profile,gain:700})}];
  await ui.file.onchange();
  assert.equal(ui.gain.valueAsNumber,6);
  const metering=ui.meter.onclick();
  await new Promise(resolve=>setTimeout(resolve,80));
  assert(ui.peak.textContent.includes("200 %"),ui.peak.textContent);
  await ui.meter.onclick();
  await metering;
  await ui.close.onclick();
  assert(ui.save.disabled);
  legacy=true;
  await ui.connect.onclick();
  assert(ui.notice.textContent.includes("Testfirmware"),ui.notice.textContent);
  assert(!ui.flash.disabled);
  console.log("OK",verified,settings,ui.notice.textContent);
})().catch(err=>{console.error(err);process.exitCode=1});
