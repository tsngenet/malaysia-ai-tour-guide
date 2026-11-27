// Deterministic local rendering. Source images are explicitly selected by the driver.
const C={paper:'#fbf7ea',green:'#244e39',light:'#e4e9d8',muted:'#637367',gold:'#c79b47',ink:'#253b30'};
const font=(size,bold=false)=>(bold?'700 ':'400 ')+size+'px "Noto Sans CJK SC","Microsoft YaHei","PingFang SC",Arial,sans-serif';
function lines(ctx,str,width,max=3){
  const result=[];let line='';
  for(const ch of Array.from(String(str||''))){
    if(ctx.measureText(line+ch).width>width&&line){result.push(line.trim());line=ch===' '?'':ch;if(result.length===max)break;}
    else line+=ch;
  }
  if(result.length<max&&line)result.push(line.trim());
  if(result.length===max&&result.join('').replace(/\s/g,'').length<String(str||'').replace(/\s/g,'').length){
    let last=result[max-1];while(last&&ctx.measureText(last+'…').width>width)last=last.slice(0,-1);result[max-1]=last+'…';
  }
  return result;
}
function write(ctx,str,x,y,width,size,color,bold=false,max=3){
  ctx.font=font(size,bold);ctx.fillStyle=color;ctx.textBaseline='top';const ls=lines(ctx,str,width,max);
  ls.forEach((l,i)=>ctx.fillText(l,x,y+i*(size+7)));return ls.length*(size+7);
}
async function loadImage(src){if(!src)return null;return new Promise((resolve,reject)=>{const img=new Image();img.onload=()=>resolve(img);img.onerror=()=>reject(Error('An image could not be decoded. Replace it and retry.'));img.src=src;});}
function cover(ctx,img,x,y,w,h){const s=Math.max(w/img.width,h/img.height);ctx.save();ctx.beginPath();ctx.rect(x,y,w,h);ctx.clip();ctx.drawImage(img,x+(w-img.width*s)/2,y+(h-img.height*s)/2,img.width*s,img.height*s);ctx.restore();}
export async function renderPosterPng(model,images={},qr=''){
  if(!model.rows.length||model.rows.length>25)throw Error('PNG export supports 1–25 stops. Use Print / PDF for longer routes.');
  await document.fonts?.ready;
  const width=1080,rowHeight=286,headHeight=370,footHeight=qr?250:160;
  const canvas=document.createElement('canvas');canvas.width=width;canvas.height=headHeight+model.rows.length*rowHeight+footHeight;
  const ctx=canvas.getContext('2d');if(!ctx)throw Error('Canvas is unavailable.');
  ctx.fillStyle=C.paper;ctx.fillRect(0,0,width,canvas.height);
  ctx.fillStyle=C.green;ctx.fillRect(0,0,width,headHeight);
  ctx.fillStyle=C.gold;ctx.fillRect(50,42,70,7);
  write(ctx,'MALAYSIA  •  TOUR ITINERARY',50,66,980,25,'#e8dfbb',true,1);
  let y=115;y+=write(ctx,model.title.zh||model.title.en,50,y,980,model.title.zh?52:44,'#fffdf6',true,2);
  if(model.title.zh)y+=write(ctx,model.title.en,50,y+8,980,30,'#fffdf6',false,2);
  write(ctx,(model.confirmed?'PUBLISHED ITINERARY':'DRAFT PREVIEW')+'  |  '+(model.startTime||'')+' – '+(model.endTime||'')+(model.tentative?'  •  Tentative':''),50,321,980,23,'#e8dfbb',false,1);
  for(let i=0;i<model.rows.length;i++){
    const r=model.rows[i],top=headHeight+i*rowHeight,photo=await loadImage(images[r.key]);
    ctx.fillStyle=i%2?'#f1eedf':C.paper;ctx.fillRect(0,top,width,rowHeight);
    ctx.fillStyle=C.green;ctx.fillRect(52,top+22,150,69);
    write(ctx,r.arrival||'—',65,top+30,130,35,'#ffffff',true,1);
    write(ctx,'DAY '+r.day,62,top+106,145,19,C.muted,true,1);
    write(ctx,String(i+1).padStart(2,'0'),62,top+140,145,26,C.green,true,1);
    const x=230,w=photo?535:800;let ty=top+22;
    if(r.zh)ty+=write(ctx,r.zh,x,ty,w,33,C.green,true,2);
    ty+=write(ctx,r.name,x,ty+6,w,27,C.ink,true,2);
    ty+=write(ctx,(r.duration?r.duration+' min visit  •  ':'')+'Depart '+r.departure+(r.tentative?'  (tentative)':''),x,ty+5,w,19,C.muted,false,1);
    if(r.introZh&&ty+30<top+rowHeight-24)ty+=write(ctx,r.introZh,x,ty+10,w,21,C.muted,false,2);
    if(r.intro&&ty+30<top+rowHeight-24)write(ctx,r.intro,x,ty+7,w,20,C.muted,false,Math.min(2,Math.floor((top+rowHeight-ty-24)/27)));
    if(photo)cover(ctx,photo,790,top+20,240,rowHeight-40);
    ctx.fillStyle='#d9dece';ctx.fillRect(50,top+rowHeight-2,980,1);
  }
  const footer=canvas.height-footHeight;ctx.fillStyle=C.green;ctx.fillRect(0,footer,width,footHeight);
  if(qr){const img=await loadImage(qr);ctx.imageSmoothingEnabled=false;ctx.drawImage(img,825,footer+25,195,195);ctx.imageSmoothingEnabled=true;}
  const w=qr?720:980;
  write(ctx,model.confirmed?'Scan for the passenger itinerary':'Preview only – not a passenger link',50,footer+32,w,28,'#ffffff',true,2);
  write(ctx,model.confirmed?model.code:'Publish to generate the tour QR code.',50,footer+80,w,23,'#e8dfbb',false,2);
  if(qr)write(ctx,'Planned times may change. Confirm local opening hours.',50,footer+140,w,21,'#e8dfbb',false,2);
  return await new Promise((resolve,reject)=>canvas.toBlob(b=>b?resolve(b):reject(Error('PNG generation failed.')),'image/png'));
}
