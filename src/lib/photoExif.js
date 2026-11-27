/** Read only JPEG EXIF GPS tags. No invented location for missing or malformed metadata. */
export async function readPhotoGps(file) {
  if(!file || file.type!=='image/jpeg') return null;
  try {
    const v=new DataView(await file.slice(0,524288).arrayBuffer());
    if(v.byteLength<4||v.getUint16(0)!==0xffd8)return null;
    for(let p=2;p+4<=v.byteLength;) {
      if(v.getUint8(p)!==255) return null;
      const marker=v.getUint8(p+1);
      if(marker===0xda||marker===0xd9)break;
      const len=v.getUint16(p+2),end=p+2+len;
      if(len<2||end>v.byteLength)break;
      if(marker===0xe1&&len>=14&&v.getUint32(p+4)===0x45786966&&v.getUint16(p+8)===0) {
        const t=p+10, le=v.getUint16(t)===0x4949;
        if(!le&&v.getUint16(t)!==0x4d4d)return null;
        const u16=x=>{if(x<t||x+2>end)throw Error('bounds');return v.getUint16(x,le)};
        const u32=x=>{if(x<t||x+4>end)throw Error('bounds');return v.getUint32(x,le)};
        if(u16(t+2)!==42)return null;
        function entries(offset) {
          const base=t+offset,count=u16(base);
          if(count>512||base+2+12*count>end)throw Error('bounds');
          const map=new Map();
          for(let i=0;i<count;i++){const e=base+2+i*12;map.set(u16(e),{type:u16(e+2),count:u32(e+4),value:e+8});}
          return map;
        }
        const ptr=entries(u32(t+4)).get(0x8825);
        if(!ptr||ptr.type!==4||ptr.count!==1)return null;
        const gps=entries(u32(ptr.value));
        const ref=tag=>{const e=gps.get(tag);if(!e||e.type!==2||e.count<1||e.count>4)throw Error('ref');return String.fromCharCode(v.getUint8(e.value))};
        const degrees=tag=>{
          const e=gps.get(tag);if(!e||e.type!==5||e.count!==3)throw Error('rationals');
          const at=t+u32(e.value);
          const values=[0,8,16].map(n=>{const d=u32(at+n+4);if(!d)throw Error('denominator');return u32(at+n)/d});
          if(values[1]>=60||values[2]>=60)throw Error('minutes');
          return values[0]+values[1]/60+values[2]/3600;
        };
        const latRef=ref(1),lngRef=ref(3);
        if(!['N','S'].includes(latRef)||!['E','W'].includes(lngRef))return null;
        const lat=degrees(2)*(latRef==='S'?-1:1),lng=degrees(4)*(lngRef==='W'?-1:1);
        return Math.abs(lat)<=90&&Math.abs(lng)<=180&&(lat!==0||lng!==0)?{lat,lng}:null;
      }
      p=end;
    }
  } catch { return null; }
  return null;
}
