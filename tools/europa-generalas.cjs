// A public/europa.js előállítója (az országhatárok és a német TSO-zónák).
// Használat (egy külön, üres mappában):
//   npm i d3-geo topojson-client topojson-server world-atlas
//   curl -O https://raw.githubusercontent.com/eurostat/Nuts2json/master/pub/v2/2021/4326/10M/nutsrg_2.json
//   node europa-generalas.cjs kimenet.js nutsrg_2.json     (utána másold a public/europa.js helyére)
// Országlista: lent az N tábla (elhagyott: Oroszország, a Kaukázus és a törpeállamok, Máltával együtt); a BY szürke és nem állítható.
const fs=require('fs');
const topojson=require('topojson-client');
const topo=require('world-atlas/countries-50m.json');
const N={Albania:'AL',Austria:'AT',Belarus:'BY',Belgium:'BE','Bosnia and Herz.':'BA',Bulgaria:'BG',Croatia:'HR',Cyprus:'CY','N. Cyprus':'CY',Czechia:'CZ',Denmark:'DK','Faeroe Is.':'DK',Estonia:'EE',Finland:'FI','Åland':'FI',France:'FR',Germany:'DE',Greece:'GR',Hungary:'HU',Iceland:'IS',Ireland:'IE',Italy:'IT',Kosovo:'XK',Latvia:'LV',Lithuania:'LT',Luxembourg:'LU',Moldova:'MD',Montenegro:'ME',Netherlands:'NL',Macedonia:'MK',Norway:'NO',Poland:'PL',Portugal:'PT',Romania:'RO',Serbia:'RS',Slovakia:'SK',Slovenia:'SI',Spain:'ES',Sweden:'SE',Switzerland:'CH',Turkey:'TR',Ukraine:'UA','United Kingdom':'GB',Jersey:'GB',Guernsey:'GB','Isle of Man':'GB'};
(async()=>{
const d3=await import('d3-geo');
const W=1000;let H=860;
const proj=d3.geoConicConformal().parallels([40,65]).rotate([-14,0]);
const pts={type:'MultiPoint',coordinates:[[-24.5,63.5],[-24.5,65.5],[-9.5,36],[40.25,49.5],[31,71.2],[25,34.8],[-9.5,43]]};proj.fitWidth(W-16,pts);{const b=d3.geoPath(proj).bounds(pts);const t=proj.translate();proj.translate([t[0]-b[0][0]+8,t[1]-b[0][1]+8]);H=Math.ceil(b[1][1]-b[0][1]+16);}
proj.clipExtent([[-20,-20],[W+20,H+20]]);
const path=d3.geoPath(proj).digits(1);
const groups={};
for(const g of topo.objects.countries.geometries){const k=N[g.properties.name];if(k)(groups[k]=groups[k]||[]).push(g);}
const out=[];
for(const k of Object.keys(groups).sort()){
  const geom=topojson.merge(topo,groups[k]);
  const d=path(geom); if(!d){console.error('ures',k);continue;}
  const a=path.area(geom); const o={k,d}; if(k==='BY')o.n=1; /* szürke, nem állítható */
  if(a<45){const c=path.centroid(geom);o.c=[+c[0].toFixed(1),+c[1].toFixed(1)];}
  out.push(o); 
}
// Németország: a négy TSO szabályozási zónája, Eurostat NUTS-2 régiókból összevonva (közelítés)
{
  const nuts=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
  const tso=id=>/^DE1/.test(id)?'DE-TBW':/^DE(30|40|60|80|D|E|G)/.test(id)?'DE-50H':(/^DE(A|B|C)/.test(id)||id==='DE27')?'DE-AMP':'DE-TEN';
  const de={type:'FeatureCollection',features:nuts.features.filter(f=>f.properties.id.startsWith('DE'))};
  const t2=require('topojson-server').topology({r:de},1e6);
  const i=out.findIndex(o=>o.k==='DE'); out.splice(i,1);
  for(const k of ['DE-50H','DE-AMP','DE-TBW','DE-TEN']){
    let geom=topojson.merge(t2,t2.objects.r.geometries.filter(g=>tso(g.properties.id)===k));
    if(d3.geoArea(geom)>6){geom={type:geom.type,coordinates:geom.coordinates.map(p=>p.map(r=>r.slice().reverse()))};}
    out.push({k,d:path(geom)});
    console.error(k,'terulet px',Math.round(path.area(geom)));
  }
  out.sort((a,b)=>a.k<b.k?-1:1);
}
console.error(out.length,'orszag', out.filter(o=>o.c).map(o=>o.k).join(','));
fs.writeFileSync(process.argv[2],'/* Európa országhatárai. Forrás: Natural Earth 1:50m (közkincs), world-atlas; a német TSO-zónák: © EuroGeographics, Eurostat NUTS 2021 (1:10M). viewBox: 0 0 '+W+' '+H+' */\nwindow.EUROPA_TERKEP='+JSON.stringify({w:W,h:H,orszagok:out})+';\n');
})();
