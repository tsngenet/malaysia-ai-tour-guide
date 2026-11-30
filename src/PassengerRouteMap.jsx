import React,{useEffect,useRef} from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';

export function PassengerRouteMap({stops,index}) {
  const element=useRef(null);
  useEffect(()=>{
    const points=stops.flatMap((s,i)=>Number.isFinite(s.coordinates?.lat)&&Number.isFinite(s.coordinates?.lng)?[{...s,i}]:[]);
    if(!points.length)return;
    const map=L.map(element.current,{scrollWheelZoom:false});
    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png',{maxZoom:19,attribution:'© OpenStreetMap contributors'}).addTo(map);
    const bounds=L.latLngBounds([]);
    for(const s of points){
      const point=[s.coordinates.lat,s.coordinates.lng], label=document.createElement('span');
      label.textContent=s.title; bounds.extend(point);
      L.circleMarker(point,{radius:s.i===index?10:6,color:s.i===index?'#a20e39':'#37584d',fillOpacity:1}).bindTooltip(label).addTo(map);
    }
    map.fitBounds(bounds,{padding:[22,22],maxZoom:15});
    return ()=>map.remove();
  },[stops,index]);
  return stops.some(s=>s.coordinates)?<div ref={element} style={{height:'15rem'}} aria-label="Map of this departure's stops"/>:null;
}