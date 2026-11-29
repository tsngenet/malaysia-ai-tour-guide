import React,{useEffect,useRef,useState} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { MapControls, computePolylineDistanceMeters } from './common/MapControls.jsx';
const pin=(kind)=>L.divIcon({className:'collector-pin '+kind,html:'<span></span>',iconSize:[22,22],iconAnchor:[11,11]});
export function PersonalMap({places,fix,street,onSelect,onPick,focus,visible,picked,segments=[]}){
 const root=useRef(null),map=useRef(null),layer=useRef(null),tile=useRef(null),ruler=useRef(null),handlers=useRef({});
 const [error,setError]=useState(false),[measuring,setMeasuring]=useState(false),[points,setPoints]=useState([]);
 handlers.current={onSelect,onPick,measuring};
 useEffect(()=>{
 const m=L.map(root.current,{zoomControl:true,attributionControl:true,minZoom:3,maxZoom:19}).setView([4.2,102],6);
 map.current=m;layer.current=L.layerGroup().addTo(m);ruler.current=L.layerGroup().addTo(m);
 L.control.scale({position:'bottomright',metric:true,imperial:false,maxWidth:100}).addTo(m);
 m.on('click',e=>{if(handlers.current.measuring){setPoints(old=>[...old,e.latlng]);return;}handlers.current.onPick?.({lat:e.latlng.lat,lng:e.latlng.lng});});
 return()=>{m.remove();map.current=null;};
 },[]);
 useEffect(()=>{const m=map.current;if(!m)return;setError(false);
 if(tile.current){tile.current.remove();tile.current=null;}
 if(street){const t=L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a> contributors',updateWhenIdle:true,keepBuffer:0});t.on('tileerror',()=>setError(true));t.addTo(m);tile.current=t;}
 return()=>{if(tile.current){tile.current.remove();tile.current=null;}};
 },[street]);
 useEffect(()=>{const l=layer.current;if(!l)return;l.clearLayers();
 for(const p of places){const node=document.createElement('span');node.textContent=p.name;L.marker([p.location.lat,p.location.lng],{icon:pin('saved'),keyboard:true,title:p.name}).bindTooltip(node).on('click',()=>{if(!handlers.current.measuring)handlers.current.onSelect(p);else setPoints(old=>[...old,L.latLng(p.location.lat,p.location.lng)]);}).addTo(l);}
 for(const segment of segments){if(segment.length>1)L.polyline(segment.map(p=>[p.lat,p.lng]),{color:'#a31b2e',weight:4,opacity:.85,interactive:false}).addTo(l);}
 if(picked)L.marker([picked.lat,picked.lng],{icon:pin('picked'),interactive:false}).addTo(l);
 if(fix){L.circle([fix.lat,fix.lng],{radius:fix.accuracy,color:'#287de5',weight:1,fillOpacity:.1,interactive:false}).addTo(l);L.marker([fix.lat,fix.lng],{icon:pin('current'),interactive:false}).addTo(l);}
 },[places,fix,picked,segments]);
 useEffect(()=>{const l=ruler.current;if(!l)return;l.clearLayers();if(points.length>1)L.polyline(points,{color:'#175ba7',dashArray:'7 6',weight:3,interactive:false}).addTo(l);points.forEach(p=>L.circleMarker(p,{radius:5,color:'#175ba7',fillOpacity:1,interactive:false}).addTo(l));},[points]);
 useEffect(()=>{if(focus&&map.current)map.current.setView([focus.lat,focus.lng],15);},[focus]);
 useEffect(()=>{if(visible)requestAnimationFrame(()=>map.current?.invalidateSize());},[visible]);
 const distance=computePolylineDistanceMeters(points);
 const fit=()=>{const m=map.current;if(!m)return;const all=[...places.map(p=>[p.location.lat,p.location.lng]),...segments.flat().map(p=>[p.lat,p.lng]),...(fix?[[fix.lat,fix.lng]]:[]),...(picked?[[picked.lat,picked.lng]]:[])];if(all.length)m.fitBounds(L.latLngBounds(all),{padding:[30,50],maxZoom:17});else m.setView([4.2,102],6);};
 return <div className="personal-map"><div ref={root} className="personal-map-canvas" aria-label="Saved places map"/>
 <MapControls
   onFit={fit}
   onZoomSelect={z=>map.current?.setZoom(z)}
   measuring={measuring}
   onToggleRuler={()=>{setMeasuring(v=>!v);setPoints([]);}}
   pointsCount={points.length}
   distanceMeters={distance}
   onUndoPoint={()=>setPoints(v=>v.slice(0,-1))}
 />
 {!street&&<div className="map-local-label">Local map — no street tiles</div>}{street&&error&&<div role="status" className="map-local-label">Some street tiles unavailable. Pins still work.</div>}</div>;
}
