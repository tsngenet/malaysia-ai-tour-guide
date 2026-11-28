import React,{useEffect,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
const pin=(kind)=>L.divIcon({className:'collector-pin '+kind,html:'<span></span>',iconSize:[22,22],iconAnchor:[11,11]});
export function PersonalMap({places,fix,street,onSelect,onPick,focus,visible,picked,segments=[]}){
 const root=useRef(null),map=useRef(null),layer=useRef(null),tile=useRef(null),handlers=useRef({onSelect,onPick});
 handlers.current={onSelect,onPick};
 const [error,setError]=useState(false);
 useEffect(()=>{
 const m=L.map(root.current,{zoomControl:true,attributionControl:true}).setView([4.2,102],6);
 map.current=m;layer.current=L.layerGroup().addTo(m);
 m.on('click',e=>handlers.current.onPick?.({lat:e.latlng.lat,lng:e.latlng.lng}));
 return()=>{m.remove();map.current=null;};
 },[]);
 useEffect(()=>{const m=map.current;if(!m)return;setError(false);
 if(tile.current){tile.current.remove();tile.current=null;}
 if(street){const t=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',updateWhenIdle:true,keepBuffer:0});t.on('tileerror',()=>setError(true));t.addTo(m);tile.current=t;}
 return()=>{if(tile.current){tile.current.remove();tile.current=null;}};
 },[street]);
 useEffect(()=>{const l=layer.current;if(!l)return;l.clearLayers();
 for(const p of places){const node=document.createElement('span');node.textContent=p.name;L.marker([p.location.lat,p.location.lng],{icon:pin('saved'),keyboard:true,title:p.name}).bindTooltip(node).on('click',()=>handlers.current.onSelect(p)).addTo(l);}
 for(const segment of segments){if(segment.length>1)L.polyline(segment.map(p=>[p.lat,p.lng]),{color:'#a31b2e',weight:4,opacity:.85,interactive:false}).addTo(l);}
 if(picked)L.marker([picked.lat,picked.lng],{icon:pin('picked'),interactive:false}).addTo(l);
 if(fix){L.circle([fix.lat,fix.lng],{radius:fix.accuracy,color:'#287de5',weight:1,fillOpacity:.1,interactive:false}).addTo(l);L.marker([fix.lat,fix.lng],{icon:pin('current'),interactive:false}).addTo(l);}
 },[places,fix,picked,segments]);
 useEffect(()=>{if(focus&&map.current)map.current.setView([focus.lat,focus.lng],15);},[focus]);
 useEffect(()=>{if(visible)requestAnimationFrame(()=>map.current?.invalidateSize());},[visible]);
 return <div className="personal-map"><div ref={root} className="personal-map-canvas" aria-label="Saved places map"/>{!street&&<div className="map-local-label">Local coordinate map · no street tiles</div>}{street&&error&&<div role="status" className="map-local-label">Some street tiles unavailable. Pins still work.</div>}</div>;
}
