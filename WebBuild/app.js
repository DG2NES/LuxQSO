import {ESPLoader,Transport} from "esptool-js";

import md5 from "blueimp-md5";



const $ = id => document.getElementById(id);

const fields = [

  ["pwm","Trägerfrequenz","Hz",16000,75000,25000,"carrier"],

  ["pwm","Tastgrad unten","%",1,97,10,"low"],

  ["pwm","Tastgrad oben","%",3,99,90,"high"],

  ["voice","Mikrofonverstärkung","dB",-24,30,0,"gain"],

  ["cw","CW-Frequenz","Hz",300,1500,700,"tone"],

  ["cw","CW-Hub","%",10,100,100,"depth"],

  ["cw","PTT-Einschaltverzögerung","ms",1,40,8,"ptt"],

  ["cw","CW-Einschaltverzögerung","ms",1,40,8,"key"]

];

for (const [area,title,unit,min,max,value,id] of fields) {

  const label=document.createElement("label");

  label.innerHTML=title+" · "+unit+'<input type="number" required id="'+id+'" min="'+min+'" max="'+max+'" value="'+value+'"><small>'+min+" bis "+max+" "+unit+"</small>";

  $(area).append(label);

}

const ids=["carrier","low","high","gain","tone","depth","monitor","ptt","key","enabled"];

const defaults=[25000,10,90,0,700,100,1,8,8,0];

let port, reader, loop, reply, active, busy=false, measuring=false, polling=false;

const pause = ms => new Promise(resolve=>setTimeout(resolve,ms));

function message(s,err=false){

  $("notice").textContent=s;

  $("notice").className=err?"error":"";

}

function values(){

  return ids.map(id=>$(id).type==="checkbox"?Number($(id).checked):$(id).valueAsNumber);

}

function valid(a){

  return a.length===10 && a.every(Number.isInteger) &&

    fields.every(([, , ,min,max, ,id])=>{

      const v=a[ids.indexOf(id)];

      return v>=min && v<=max;

    }) && a[2]-a[1]>=2 && [0,1].includes(a[6]) && [0,1].includes(a[9]);

}

function refresh(){

  const v=values();

  const ok=valid(v);

  $("range").textContent=ok?"Arbeitspunkt "+(v[1]+v[2])/2+" % · Sprachhub ±"+(v[2]-v[1])/2+" % · "+(v[0]>39000?9:10)+" Bit":"Ganze Zahlen im Bereich eingeben. Die Grenzen müssen mindestens 2 Prozentpunkte auseinanderliegen.";

  $("connect").disabled=$("flash").disabled=busy||!!port||!navigator.serial;

  $("close").disabled=$("read").disabled=$("meter").disabled=busy||!active;

  $("save").disabled=$("try").disabled=busy||!active||!ok;

  $("export").disabled=busy||!ok;

  $("reset").disabled=$("import").disabled=busy;

  for(const id of ids) $(id).disabled=busy;

  $("active").textContent=active?

    "Im Gerät: "+(active[9]?"Ausgang freigegeben":"Ausgang gesperrt")+

    (v.join()!==active.join()?" · Eingaben noch nicht übernommen":""):"Gerätestatus unbekannt";

}

function fill(v){

  if(!valid(v)) throw Error("Ungültige Einstellungen oder falsches Dateiformat.");

  ids.forEach((id,i)=>{

    if($(id).type==="checkbox") $(id).checked=!!v[i];

    else $(id).value=v[i];

  });

  refresh();

}

function stopMeter(){

  measuring=false;

  $("meter").textContent="Mikrofon prüfen";

  $("peak").textContent="Spitzenpegel nach Verstärkung";

  $("bar").value=0;

}

async function close(){

  const device=port;

  port=null;

  active=null;

  stopMeter();

  $("board").textContent="Getrennt";

  if(reply) reply.reject(Error("USB getrennt."));

  if(reader) await reader.cancel().catch(()=>{});

  if(loop) await loop;

  if(device) await device.close().catch(()=>{});

  refresh();

}

async function listen(device){

  const stream=device.readable.getReader();

  reader=stream;

  let buffer="";

  const decode=new TextDecoder();

  try{

    while(port===device){

      const {value,done}=await stream.read();

      if(done) break;

      buffer+=decode.decode(value,{stream:true});

      const lines=buffer.split("\n");

      buffer=lines.pop().slice(-180);

      for(const line of lines){

        if(reply && line.startsWith("LFT1 ")){
          $("install").open=true;
          reply.reject(Error("USB-Testfirmware 1.0 erkannt. Oben Firmware V0.1 installieren, dann erneut verbinden."));
          continue;
        }
        if(!reply || !line.startsWith("LF2 ")) continue;

        const parts=line.trim().split(" ");

        if(parts[1]==="ERR") reply.reject(Error({

          BUSY:"PTT und CW loslassen, dann erneut versuchen.",

          PWM:"Der ESP konnte die Trägerfrequenz nicht einstellen.",

          NVS:"Speichern fehlgeschlagen. Nach Neustart erneut auslesen.",

          RANGE:"Der Sender lehnt diese Werte ab."

        }[parts[2]]||"Fehler im Sender."));

        else if(parts[1]===reply.type) reply.resolve(parts.slice(2));

      }

    }

  }catch{/* Abgezogener Stecker */}

  finally{

    stream.releaseLock();

    if(reader===stream) reader=null;

    if(port===device){

      if(reply) reply.reject(Error("USB getrennt."));

      port=null;

      active=null;

      stopMeter();

      $("board").textContent="Getrennt";

      message("Verbindung verloren. Board wieder anschließen.",true);

      refresh();

      await device.close().catch(()=>{});

    }

  }

}

async function request(command,probe=false){

  if(!port || reply) throw Error("USB ist nicht bereit.");

  const writer=port.writable.getWriter();

  let timer, retry;

  try{

    const response=new Promise((resolve,reject)=>{

      reply={resolve,reject,type:command==="LEVEL"?"LEVEL":"CFG"};

      if(probe){
        retry=setTimeout(()=>{
          if(reply) writer.write(new TextEncoder().encode("\nGET\nLF2 GET\n")).catch(reject);
        },1200);
      }
      timer=setTimeout(()=>reject(Error("Port offen, aber keine Antwort. PTT und CW lösen. Beim ersten Start oben Firmware V0.1 installieren.")),3500);

    });

    const data=new TextEncoder().encode("LF2 "+command+"\n");

    return await Promise.race([response,writer.write(data).then(()=>response)]);

  }finally{

    clearTimeout(timer);
    clearTimeout(retry);

    reply=null;

    writer.releaseLock();

  }

}

async function read(expected,probe=false){

  const [version,...numbers]=await request("GET",probe);

  const v=numbers.slice(0,10).map(Number);

  if(version!=="V0.1"||numbers.length!==13||!valid(v)) throw Error("Firmware passt nicht zu dieser Seite.");

  if(expected && expected.join()!==v.join()) throw Error("Der gelesene Wert weicht ab. Bitte erneut auslesen.");

  active=v;

  $("board").textContent="Verbunden · "+version;

  fill(v);

  if(numbers.slice(10).includes("0")) throw Error("Gerätefehler bei Speicher, PWM oder Audio. Neustart und Aufbau prüfen.");

}

async function run(action){

  if(busy) return;

  busy=true;

  stopMeter();

  refresh();

  try{

    while(polling) await pause(20);

    await action();

  }catch(e){

    if(!active && port) await close();

    message(e.name==="NotFoundError"?"Keine Auswahl getroffen.":e.message,true);

  }finally{

    busy=false;

    refresh();

  }

}

$("connect").onclick=()=>run(async()=>{

  const device=await navigator.serial.requestPort();

  try{
    await device.open({baudRate:115200});
  }catch(e){
    throw Error("Windows konnte den Port nicht öffnen. Seriellen Monitor schließen und den USB-Port des C3 wählen. "+e.message);
  }

  port=device;

  loop=listen(device);

  message("Lese Sender …");

  await pause(450);

  await read(null,true);

  message("Aktuelle Werte vom Sender gelesen.");

});

$("close").onclick=()=>run(async()=>{await close();message("USB getrennt. Aktive Werte bleiben bis zum Neustart erhalten.");});

$("read").onclick=()=>run(async()=>{await read();message("Aktive Einstellungen neu gelesen.");});

async function apply(save){

  const v=values();

  if(!valid(v)) throw Error("Werte prüfen.");

  if(v[9] && !active[9] && !confirm("Ausgang freigeben? Nur mit geprüftem aktiv-HIGH-Eingang und gesichertem Aufbau fortfahren.")) return;

  if(save && v[9] && active[9] && !confirm("Freigabe auch nach dem Einschalten beibehalten?")) return;

  await request((save?"SAVE ":"TRY ")+v.join(" "));

  await read(v);

  message(save?"Im ESP gespeichert und zurückgelesen.":"Bis zum nächsten Neustart übernommen und zurückgelesen.");

}

$("try").onclick=()=>run(()=>apply(false));

$("save").onclick=()=>run(()=>apply(true));

$("reset").onclick=()=>{fill(defaults);message("Vorgaben im Formular geladen. Zur Übernahme ausprobieren oder speichern.");};

$("export").onclick=()=>{

  const profile={format:"LF2",...Object.fromEntries(ids.map((id,i)=>[id,values()[i]]))};

  profile.enabled=0;

  const a=document.createElement("a");

  a.href=URL.createObjectURL(new Blob([JSON.stringify(profile,null,2)],{type:"application/json"}));

  a.download="LuxQSO-"+profile.carrier+"Hz-"+profile.gain+"dB.json";

  a.click();

  setTimeout(()=>URL.revokeObjectURL(a.href),3000);

};

$("import").onclick=()=>$("file").click();

$("file").onchange=()=>run(async()=>{

  const f=$("file").files[0];

  $("file").value="";

  if(!f) return;

  if(f.size>10000) throw Error("Datei zu groß.");

  const obj=JSON.parse(await f.text());

  if(obj?.format!=="LF2") throw Error("Kein LuxQSO-Profil.");

  fill(ids.map(id=>id==="enabled"?0:obj[id]));

  message("Profil im Formular geladen. Ausgang bei Übernahme gesperrt.");

});

$("meter").onclick=async()=>{

  if(measuring){stopMeter();return;}

  if(polling||busy) return;

  measuring=true;

  $("meter").textContent="Messung stoppen";

  let first=true;

  while(measuring && port){

    polling=true;

    try{

      const [raw,clips]=(await request("LEVEL")).map(Number);

      if(!measuring) break;

      // Der erste Messwert enthält den Zeitraum vor dem Klick.

      if(first){first=false;continue;}

      const percent=Math.round(raw*Math.pow(10,active[3]/20)/1500);

      $("bar").value=Math.min(100,percent);

      $("peak").textContent=percent+" % · "+clips+" begrenzte Samples";

    }catch(e){

      stopMeter();

      message(e.message,true);

    }finally{polling=false;}

    if(measuring) await pause(350);

  }

};

for(const id of ids) $(id).oninput=refresh;

fill(defaults);

if(!navigator.serial) message("Bitte in Chrome oder Edge am PC öffnen. Web Serial ist hier nicht verfügbar.",true);



$("flash").onclick=()=>run(async()=>{

  if(!confirm("Die installierte Software wird überschrieben. Ist das Lasermodul stromlos und der richtige ESP32-C3 angeschlossen?")) return;

  const device=await navigator.serial.requestPort();

  const transport=new Transport(device);

  const out=$("log");

  out.textContent="";

  const terminal={

    clean(){out.textContent="";},

    write(s){out.textContent+=s;out.scrollTop=out.scrollHeight;},

    writeLine(s){this.write(s+"\n");}

  };

  const loader=new ESPLoader({transport,baudrate:115200,terminal});

  $("progress").hidden=false;

  $("progress").value=0;

  message("Installation läuft. USB angeschlossen lassen.");

  let verified=false;

  try{

    await loader.main();

    if(loader.chip.CHIP_NAME!=="ESP32-C3") throw Error("Falscher Chip. Nur ESP32-C3 unterstützt.");

    if(await loader.getFlashSize()!==4096) throw Error("4 MB Flash erforderlich. Größe konnte nicht bestätigt werden.");

    const fileArray=IMAGES.map(part=>({address:part.address,data:atob(part.base64)}));

    const total=fileArray.reduce((sum,f)=>sum+f.data.length,0);

    await loader.writeFlash({

      fileArray,flashMode:"keep",flashSize:"keep",flashFreq:"keep",

      compress:true,eraseAll:false,calculateMD5Hash:data=>md5(data),

      reportProgress(i,written,size){

        const prev=fileArray.slice(0,i).reduce((sum,f)=>sum+f.data.length,0);

        $("progress").value=99*(prev+fileArray[i].data.length*written/size)/total;

      }

    });

    verified=true;

    $("progress").value=100;

    await loader.after("hard_reset").catch(()=>terminal.writeLine("Zum Neustart USB abziehen."));

  }finally{

    if(device.readable || device.writable) await transport.disconnect().catch(()=>{});

    if(verified) {

      $("board").textContent="Bitte neu verbinden";

      message("Firmware geschrieben und geprüft. USB kurz abziehen, einstecken und nach zwei Sekunden verbinden.");

      terminal.writeLine("Installation geprüft. USB neu einstecken und verbinden.");

    } else terminal.writeLine("Installation abgebrochen. Anschluss prüfen und ggf. BOOT + RESET verwenden.");

  }

});

