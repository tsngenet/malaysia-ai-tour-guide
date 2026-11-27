import React,{useEffect,useMemo,useRef,useState} from 'react';
import QRCode from 'qrcode';
import {buildPosterModel} from '../lib/posterModel.js';
import {renderPosterPng} from '../lib/posterCanvas.js';

export function PassengerPoster({tour,confirmed=false,onClose}){
  const model=useMemo(()=>buildPosterModel(tour,{confirmed}),[tour,confirmed]);
  const [photos,setPhotos]=useState({}),[permission,setPermission]=useState(false),[qr,setQr]=useState('');
  const [error,setError]=useState(''),[busy,setBusy]=useState(false);
  const urls=useRef(new Map());
  useEffect(()=>()=>{for(const url of urls.current.values())URL.revokeObjectURL(url);urls.current.clear();},[]);
  useEffect(()=>{let active=true;setQr('');if(model.passengerLink)QRCode.toDataURL(model.passengerLink,{width:320,margin:4}).then(v=>{if(active)setQr(v);}).catch(()=>{if(active)setError('Unable to create the published tour QR.');});return()=>{active=false};},[model.passengerLink]);
  function remove(key){const old=urls.current.get(key);if(old)URL.revokeObjectURL(old);urls.current.delete(key);setPhotos(p=>{const copy={...p};delete copy[key];return copy;});}
  function select(key,e){
    const file=e.target.files?.[0];e.target.value='';if(!file)return;setError('');
    if(!permission){setError('Confirm image usage rights before selecting a photo.');return;}
    if(!['image/jpeg','image/png','image/webp'].includes(file.type)||file.size>8*1024*1024){setError('Choose a JPEG, PNG or WebP under 8 MB.');return;}
    const url=URL.createObjectURL(file);const img=new Image();
    img.onload=()=>{const old=urls.current.get(key);if(old)URL.revokeObjectURL(old);urls.current.set(key,url);setPhotos(p=>({...p,[key]:url}));};
    img.onerror=()=>{URL.revokeObjectURL(url);setError('Photo cannot be decoded.');};img.src=url;
  }
  async function exportPng(){
    setBusy(true);setError('');
    try{if(model.confirmed&&!qr)throw Error('Published QR is not ready. Retry shortly.');
      const blob=await renderPosterPng(model,permission?photos:{},qr);
      const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=(model.code||'tour-preview')+'.png';a.click();setTimeout(()=>URL.revokeObjectURL(url),5000);
    }catch(e){setError(e.message);}finally{setBusy(false);}
  }
  return <div className="operator-container passenger-poster-view">
    <header className="operator-header poster-tools"><div><span className="operator-badge">PASSENGER DESIGN</span><h1>Itinerary Poster</h1><p>English and Chinese, mobile-friendly and printable.</p></div><button className="btn-subtle" onClick={onClose}>Back to planner</button></header>
    <section className="operator-section-card poster-tools"><p>{model.confirmed?'Published snapshot: the QR opens the confirmed passenger itinerary.':'Draft preview: no passenger QR until Firebase confirms publication.'}</p>
      <label className="poster-permission"><input type="checkbox" checked={permission} onChange={e=>setPermission(e.target.checked)}/> I own these photos or have permission to share them with passengers.</label>
      <p className="recorder-muted">Photos are optional, used in this local poster only. Recorder photos are never selected automatically. PNG export does not retain source GPS metadata.</p>
      {error&&<p role="alert" className="recorder-error">{error}</p>}
      <div className="recorder-row"><button type="button" className="btn-primary" disabled={busy||!model.rows.length||(model.confirmed&&!qr)} onClick={exportPng}>{busy?'Generating PNG...':'Download PNG'}</button><button type="button" className="btn-secondary" onClick={()=>window.print()}>Print / Save PDF</button></div>
    </section>
    <article className="tour-poster" data-testid="tour-poster">
      <div className="poster-hero"><span>MALAYSIA · TOUR ITINERARY</span>{model.title.zh&&<h1 lang="zh-Hans">{model.title.zh}</h1>}<h2>{model.title.en}</h2><p>{model.confirmed?'PUBLISHED ITINERARY':'DRAFT PREVIEW'} · {model.startTime} – {model.endTime}{model.tentative?' · Tentative':''}</p></div>
      <ol className="poster-timeline">{model.rows.map((r,i)=><li key={r.key} className="poster-stop">
        <div className="poster-time"><b>{r.arrival||'—'}</b><small>DAY {r.day}</small><span>{String(i+1).padStart(2,'0')}</span></div>
        <div className="poster-details">{r.zh&&<strong lang="zh-Hans">{r.zh}</strong>}<b>{r.name}</b><small>{r.duration} min · Depart {r.departure}{r.tentative?' (tentative)':''}</small>{r.introZh&&<p lang="zh-Hans">{r.introZh}</p>}{r.intro&&<p>{r.intro}</p>}</div>
        <div className="poster-photo">{permission&&photos[r.key]&&<img src={photos[r.key]} alt={r.name}/>}<div className="poster-tools poster-photo-controls"><label>{photos[r.key]?'Replace photo':'Add photo'}<input aria-label={'Photo for '+r.name} type="file" accept="image/jpeg,image/png,image/webp" disabled={!permission||busy} onChange={e=>select(r.key,e)}/></label>{photos[r.key]&&<button type="button" onClick={()=>remove(r.key)}>Remove</button>}</div></div>
      </li>)}</ol>
      <footer className="poster-footer"><div><strong>{model.confirmed?'Scan for the passenger itinerary':'Preview only'}</strong><p>{model.confirmed?model.code:'Publish to generate the QR code.'}</p><small>Planned times may change. Confirm opening hours locally.</small></div>{qr&&<img alt="Published passenger tour QR" src={qr}/>}</footer>
    </article>
  </div>;
}
