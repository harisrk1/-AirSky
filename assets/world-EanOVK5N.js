import{C as e,D as t,E as n,O as r,S as i,T as a,a as o,b as s,c,d as l,f as u,g as d,h as f,i as p,l as m,m as ee,n as h,o as te,p as g,r as _,s as v,t as ne,u as y,v as b,w as x,x as S,y as C}from"./three-BUArsjSq.js";c.enabled=!1;var w=Math.PI/180,T=6371;function E(e,n,r=1,i=new t){let a=(90-e)*w,o=(n+180)*w,s=Math.sin(a);return i.set(-r*s*Math.cos(o),r*Math.cos(a),r*s*Math.sin(o))}function re(e){let t=e.length(),n=90-Math.acos(Math.max(-1,Math.min(1,e.y/t)))/w,r=Math.atan2(e.z,-e.x)/w-180;return r<-180&&(r+=360),{lat:n,lon:r}}function D(e,n){let r=e*w,i=(n+180)*w;return{up:E(e,n,1),east:new t(Math.sin(i),0,Math.cos(i)),north:new t(Math.sin(r)*Math.cos(i),Math.cos(r),-Math.sin(r)*Math.sin(i))}}var ie=e=>e/T,ae=e=>e*100*.3048/1e3/T*6;function O(e,t,n){let r=((t-e)%360+540)%360-180;return r===-180&&(r=180),e+r*n}function k(e,t,n,r){let i=(n-e)*w,a=(r-t)*w,o=Math.sin(i/2)**2+Math.cos(e*w)*Math.cos(n*w)*Math.sin(a/2)**2;return 2*T*Math.asin(Math.min(1,Math.sqrt(o)))}function oe(e,t,n,r){let i=r/T,a=n*w,o=e*w,s=t*w,c=Math.asin(Math.sin(o)*Math.cos(i)+Math.cos(o)*Math.sin(i)*Math.cos(a)),l=s+Math.atan2(Math.sin(a)*Math.sin(i)*Math.cos(o),Math.cos(i)-Math.sin(o)*Math.sin(c));return[c/w,l/w]}var A=(e,t,n)=>e<t?t:e>n?n:e,j=(e,t,n)=>{let r=A((n-e)/(t-e),0,1);return r*r*(3-2*r)},se=e=>e<.5?4*e*e*e:1-(-2*e+2)**3/2,M=e=>({...e});function N(e,t,n,r=M(e)){return r.lat=e.lat+(t.lat-e.lat)*n,r.lon=O(e.lon,t.lon,n),r.dist=Math.exp(Math.log(e.dist)+(Math.log(t.dist)-Math.log(e.dist))*n),r.tilt=e.tilt+(t.tilt-e.tilt)*n,r.heading=O(e.heading,t.heading,n),r.sx=e.sx+(t.sx-e.sx)*n,r.sy=e.sy+(t.sy-e.sy)*n,r}var P=new t,F=new t;function I(e,t=30){return e>=1?t:2*Math.atan(Math.tan(t/2*w)/e)/w}function L(e,t,n,r){let{up:i,east:a,north:o}=D(t.lat,t.lon),s=E(t.lat,t.lon,1),c=t.heading*w,l=t.tilt*w;F.copy(o).multiplyScalar(Math.cos(c)).addScaledVector(a,Math.sin(c)),e.position.copy(s).addScaledVector(i,t.dist*Math.cos(l)).addScaledVector(F,-t.dist*Math.sin(l)),P.copy(F).multiplyScalar(Math.cos(l)).addScaledVector(i,Math.sin(l)),e.up.copy(P),e.lookAt(s);let u=n/r;e.fov=I(u),e.aspect=u;let d=e.position.length();e.near=Math.max(5e-4,Math.min(t.dist*.2,d-1.05)),e.far=200,e.setViewOffset(n,r,-t.sx*n,-t.sy*r,n,r),e.updateProjectionMatrix()}function ce(e,t,n){return 2*e.dist*Math.tan(I(n)/2*w)/t/w}function R(e,t,n){return e.map(([e,r,i,a,o])=>{let s=o.length/t,c={id:String(e),label:r||String(e),kind:i,emergency:!!a,t:new Float32Array(s),lat:new Float32Array(s),lon:new Float32Array(s),alt:new Float32Array(s),flag:new Uint8Array(s),jump:new Uint8Array(s)};for(let e=0;e<s;e++){let r=e*t;c.t[e]=o[r],c.lat[e]=o[r+1]/100,c.lon[e]=o[r+2]/100,n?(c.alt[e]=o[r+3],c.flag[e]=o[r+4]):c.flag[e]=o[r+3]}let l=n?1200:60;for(let e=0;e<s-1;e++){let t=(c.t[e+1]-c.t[e])*10/3600,n=k(c.lat[e],c.lon[e],c.lat[e+1],c.lon[e+1])/1.852;n>2&&n/Math.max(t,1/3600)>l&&(c.jump[e]=1)}return c})}function le(e){let t=[];for(let n=0;n<e.cells.length;n++){let r=n*4;t.push({lat:e.geo[r]/1e3,lon:e.geo[r+1]/1e3,bearing:e.geo[r+2]/10,km:e.geo[r+3]/10})}return{file:e,aircraft:R(e.aircraft,5,!0),ships:R(e.ships.map(([e,t,n,r])=>[e,t,n,0,r]),4,!1),cells:t,start:e.t0,end:e.t0+(e.n-1)*e.step}}async function ue(e,t,n){let r=await fetch(`${t}demo/${e}/globe.json`,{signal:n});if(!r.ok)throw Error(`Could not load the ${e} data (${r.status})`);return le(await r.json())}function de(e,t){let n=0,r=e.length-1;if(t<e[0])return-1;if(t>=e[r])return r;for(;n<r;){let i=n+r+1>>1;e[i]<=t?n=i:r=i-1}return n}var fe={maxGap:120,hold:30,fade:6};function z(e,t,n,r){return n.lat=e.lat[t],n.lon=e.lon[t],n.alt=e.alt[t],n.flag=e.flag[t],n.alpha=Math.max(0,Math.min(1,r)),n}function B(e,t,n,r=fe){let i=e.t.length;if(i===0)return null;let a=e.t[0],o=e.t[i-1];if(t<a-r.fade||t>o+r.hold)return null;let s=de(e.t,t);if(s<0)return z(e,0,n,1-(a-t)/r.fade);if(s>=i-1)return z(e,i-1,n,(o+r.hold-t)/r.fade);let c=e.t[s],l=e.t[s+1],u=l-c;if(u>r.maxGap)return t-c<=r.hold?z(e,s,n,(c+r.hold-t)/r.fade):l-t<=r.fade?z(e,s+1,n,1-(l-t)/r.fade):null;if(e.jump[s])return z(e,s,n,1);let d=u>0?(t-c)/u:0;return n.lat=e.lat[s]+(e.lat[s+1]-e.lat[s])*d,n.lon=e.lon[s]+(e.lon[s+1]-e.lon[s])*d,n.alt=e.alt[s]+(e.alt[s+1]-e.alt[s])*d,n.flag=d<.5?e.flag[s]:e.flag[s+1],n.alpha=1,n}var V=(e,t)=>(t-e.file.t0)/e.file.tu,H=(e,t)=>(t-e.file.t0)/e.file.step;function U(e,t,n,r,i){let a=V(e,n)-6,o=V(e,r)+6,s=[];for(let e=0;e<t.t.length-1;e++){if(t.t[e+1]<a||t.t[e]>o||!t.jump[e])continue;let n=k(t.lat[e],t.lon[e],t.lat[e+1],t.lon[e+1]),r=i?k(t.lat[e+1],t.lon[e+1],i[0],i[1]):0;s.push({k:e,km:n,miss:r})}if(!s.length)return null;let c;if(i)c=s.reduce((e,t)=>t.miss<e.miss?t:e).k;else{let e=Math.max(...s.map(e=>e.km));c=s.find(t=>t.km>=.8*e).k}return{from:[t.lat[c],t.lon[c]],to:[t.lat[c+1],t.lon[c+1]],at:e.file.t0+t.t[c+1]*e.file.tu}}var pe=`/-AirSky/assets/land-B6Gvyu0M.json`,W=18e6,me=[`Jan`,`Feb`,`Mar`,`Apr`,`May`,`Jun`,`Jul`,`Aug`,`Sep`,`Oct`,`Nov`,`Dec`],G=e=>String(e).padStart(2,`0`);function he(e){let t=new Date(e+W);return`${G(t.getUTCHours())}:${G(t.getUTCMinutes())}`}function ge(e){let t=new Date(e+W);return`${t.getUTCDate()} ${me[t.getUTCMonth()]}`}function _e(e){let t=Math.round(e);if(t<60)return`${t} min`;let n=Math.floor(t/60),r=t%60;return r?`${n} h ${r} min`:`${n} h`}var ve=e=>Math.round(e).toLocaleString(`en-US`);function ye(e){return/^(the |[A-Z]{2,4}$)/.test(e)&&!/^(UAE|USA)$/.test(e)?e:/^(UAE|USA)$/.test(e)||/\b(Gulf|Sea|Ocean|Bay|Strait)\b/.test(e)?`the ${e}`:e}function be(e,t=2048){let n=document.createElement(`canvas`);n.width=t,n.height=t/2;let r=n.getContext(`2d`);r.fillStyle=`#000`,r.fillRect(0,0,n.width,n.height),r.fillStyle=`#f00`;let i=n.width/360,a=n.height/180;for(let t of e.p){r.beginPath();for(let e of t){for(let t=0;t<e.length;t+=2){let n=(e[t]/100+180)*i,o=(90-e[t+1]/100)*a;t===0?r.moveTo(n,o):r.lineTo(n,o)}r.closePath()}r.fill(`evenodd`)}let o=new p(n);return o.flipY=!1,o.minFilter=d,o.magFilter=d,o.generateMipmaps=!1,o}var K=`
  varying vec3 vWorld;
  varying vec3 vNormalW;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    vWorld = w.xyz;
    vNormalW = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`,xe=`
  precision highp float;
  uniform sampler2D uLand;
  uniform vec3 uCam;
  uniform vec3 uOcean;
  uniform vec3 uDot;
  uniform vec3 uDotRegion;
  uniform vec3 uRim;
  uniform float uPixelRatio;
  uniform float uRegion;
  varying vec3 vWorld;
  varying vec3 vNormalW;

  const float PI = 3.14159265;

  float landAt(float lat, float lon) {
    return texture2D(uLand, vec2((lon + 180.0) / 360.0, (90.0 - lat) / 180.0)).r;
  }

  // One staggered grid of dots, spacing sp degrees; r is the dot radius as a share of the spacing.
  float dots(float sp, float lat, float lon, float aa) {
    float row = floor(lat / sp + 0.5);
    float rlat = row * sp;
    float lonSp = sp / max(cos(radians(rlat)), 0.25);
    float off = mod(row, 2.0) * 0.5 * lonSp;
    float col = floor((lon - off) / lonSp + 0.5);
    float rlon = col * lonSp + off;
    vec2 d = vec2((lon - rlon) * cos(radians(lat)), lat - rlat) / sp;
    float land = step(0.5, landAt(rlat, rlon));
    float r = length(d);
    return land * (1.0 - smoothstep(0.22 - aa, 0.22 + aa, r));
  }

  void main() {
    vec3 n = normalize(vNormalW);
    vec3 p = normalize(vWorld);
    float lat = degrees(asin(clamp(p.y, -1.0, 1.0)));
    float lon = degrees(atan(p.z, -p.x)) - 180.0;
    if (lon < -180.0) lon += 360.0;

    // pixels per degree of latitude here, to pick a dot spacing that stays >= 5.5 px apart
    float pxDeg = 1.0 / max(fwidth(lat), 1e-5);
    float base = 0.03;
    float k = max(0.0, log2((5.5 * uPixelRatio) / (base * pxDeg)));
    float k0 = floor(k);
    float f = smoothstep(0.15, 0.85, fract(k));
    float s0 = base * exp2(k0);
    float s1 = s0 * 2.0;
    float m = mix(dots(s0, lat, lon, 1.2 / (s0 * pxDeg)), dots(s1, lat, lon, 1.2 / (s1 * pxDeg)), f);

    // the AIRSKY region (lat 5..40, lon 45..80) is a touch brighter
    float inLat = smoothstep(3.0, 6.0, lat) * (1.0 - smoothstep(39.0, 42.0, lat));
    float inLon = smoothstep(43.0, 46.0, lon) * (1.0 - smoothstep(79.0, 82.0, lon));
    float region = inLat * inLon * uRegion;
    vec3 dotCol = mix(uDot, uDotRegion, region);

    vec3 v = normalize(uCam - vWorld);
    float facing = clamp(dot(n, v), 0.0, 1.0);
    float rim = pow(1.0 - facing, 6.0);
    // a faint cool light from the upper left gives the sphere its form
    float light = 0.55 + 0.45 * clamp(dot(n, normalize(vec3(-0.5, 0.7, 0.6))), 0.0, 1.0);

    vec3 col = uOcean * light;
    col = mix(col, dotCol * (0.65 + 0.35 * light), m * (0.35 + 0.65 * facing));
    col += uRim * rim * 0.9;
    gl_FragColor = vec4(col, 1.0);
  }
`,Se=`
  varying vec3 vNormalV;
  varying vec3 vPosV;
  void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    vNormalV = normalize(normalMatrix * normal);
    vPosV = mv.xyz;
    gl_Position = projectionMatrix * mv;
  }
`,Ce=`
  uniform vec3 uColor;
  uniform float uStrength;
  varying vec3 vNormalV;
  varying vec3 vPosV;
  void main() {
    vec3 v = normalize(-vPosV);
    float d = dot(normalize(vNormalV), v);
    // back faces of a shell at r = 1.09: d is about -0.4 at the planet's limb and 0 at the shell's edge,
    // so the haze is brightest hugging the planet and fades out into space
    float glow = pow(clamp(-d / 0.4, 0.0, 1.0), 3.2);
    gl_FragColor = vec4(uColor * glow * uStrength, glow * uStrength);
  }
`,q={ocean:new v(`#03060c`),dot:new v(`#3f4a5c`),dotRegion:new v(`#7d8aa0`),rim:new v(`#1f4f9e`),coast:new v(`#5d6b82`),atmosphere:new v(`#2f6fe0`)},we=class{group=new l;surface;coast;atmosphere;stars;constructor(t){let n=new e({vertexShader:K,fragmentShader:xe,uniforms:{uLand:{value:null},uCam:{value:E(0,0,3)},uOcean:{value:q.ocean},uDot:{value:q.dot},uDotRegion:{value:q.dotRegion},uRim:{value:q.rim},uPixelRatio:{value:t},uRegion:{value:1}}});this.surface=new C(new x(1,192,128),n),this.surface.renderOrder=0,this.group.add(this.surface),this.atmosphere=new C(new x(1.09,128,96),new e({vertexShader:Se,fragmentShader:Ce,uniforms:{uColor:{value:q.atmosphere},uStrength:{value:.75}},side:1,blending:2,transparent:!0,depthWrite:!1})),this.group.add(this.atmosphere),this.stars=Ee(1400),this.group.add(this.stars)}setLand(e,t){this.surface.material.uniforms.uLand.value=be(e,t),this.coast=Te(e),this.group.add(this.coast)}update(e,t=1){this.surface.material.uniforms.uCam.value.set(e.x,e.y,e.z),this.coast&&(this.coast.material.opacity=.32*t)}};function Te(e){let t=[],n=E(0,0),r=E(0,0);for(let i of e.p)for(let e of i)for(let i=0;i<e.length-2;i+=2)E(e[i+1]/100,e[i]/100,1.0005,n),E(e[i+3]/100,e[i+2]/100,1.0005,r),t.push(n.x,n.y,n.z,r.x,r.y,r.z);let i=new _;return i.setAttribute(`position`,new h(new Float32Array(t),3)),new f(i,new ee({color:q.coast,transparent:!0,opacity:.32,depthWrite:!1}))}function Ee(t){let n=7,r=()=>(n=n*16807%0x7fffffff)/0x7fffffff,i=new Float32Array(t*3),a=new Float32Array(t);for(let e=0;e<t;e++){let t=r()*2-1,n=r()*Math.PI*2,o=60+r()*30,s=Math.sqrt(1-t*t);i.set([o*s*Math.cos(n),o*t,o*s*Math.sin(n)],e*3),a[e]=r()**3}let o=new _;return o.setAttribute(`position`,new h(i,3)),o.setAttribute(`aMag`,new h(a,1)),new S(o,new e({vertexShader:`
        attribute float aMag;
        varying float vMag;
        uniform float uPixelRatio;
        void main() {
          vMag = aMag;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = (0.8 + aMag * 1.8) * uPixelRatio;
        }`,fragmentShader:`
        varying float vMag;
        void main() {
          float r = length(gl_PointCoord - 0.5);
          float a = smoothstep(0.5, 0.0, r) * (0.18 + vMag * 0.55);
          gl_FragColor = vec4(vec3(0.82, 0.87, 1.0) * a, a);
        }`,uniforms:{uPixelRatio:{value:Math.min(window.devicePixelRatio,2)}},transparent:!0,depthWrite:!1,blending:2}))}var De=[[`Pakistan`,29.6,69.2,`country`],[`Iran`,32.2,54.6,`country`],[`Afghanistan`,33.9,65.8,`country`],[`Oman`,20.6,56.4,`country`],[`UAE`,23.4,54.1,`country`],[`Saudi Arabia`,23.6,45.6,`country`],[`India`,22.6,77.2,`country`],[`Yemen`,15.8,47.6,`country`],[`Arabian Sea`,15.2,63.6,`sea`],[`Gulf of Oman`,24.15,58.9,`sea`],[`Persian Gulf`,27.1,51.4,`sea`],[`Karachi`,24.86,67.01,`city`],[`Gwadar`,25.12,62.33,`city`],[`Chabahar`,25.29,60.64,`city`],[`Muscat`,23.59,58.41,`city`],[`Dubai`,25.2,55.27,`city`],[`Sohar`,24.35,56.71,`city`],[`Mumbai`,19.08,72.88,`city`]],J={sea:0,country:1,city:2},Oe=class{items=[];p=new t;toCam=new t;constructor(e){for(let[t,n,r,i]of De){let a=document.createElement(`div`);a.className=`place place--${i}`,a.textContent=t,a.setAttribute(`aria-hidden`,`true`),e.appendChild(a);let o=i===`country`?t.length*9+8:t.length*6.6+10;this.items.push({el:a,pos:E(n,r,1.002),kind:i,shown:-1,w:o,h:16})}this.items.sort((e,t)=>J[e.kind]-J[t.kind])}placed=[];update(e,t,n,r,i,a={left:0,right:0,top:0,bottom:0}){let o=r*j(3.2,2.2,i)*j(.08,.2,i),s=r*j(2.6,1.6,i)*j(.06,.14,i),c=r*j(1.1,.6,i);this.placed.length=0;for(let r of this.items){let i=r.kind===`country`?o:r.kind===`sea`?s:c,l=0;if(i>.01&&(this.toCam.copy(e.position).sub(r.pos).normalize(),l=i*j(.12,.4,this.toCam.dot(this.p.copy(r.pos).normalize()))),l>.01){this.p.copy(r.pos).project(e);let i=(this.p.x*.5+.5)*t,o=(-this.p.y*.5+.5)*n,s=r.kind===`city`?i-6:i-r.w/2,c=r.kind===`city`?i+7+r.w:s+r.w;l*=1-a.left*(1-j(t*.47,t*.53,s)),l*=1-a.right*(1-j(t*.5,t*.44,c)),l*=1-a.top*(1-j(n*.44,n*.54,o));for(let e of a.more?[a.box,...a.more]:[a.box]){if(!e||e.a<=.01)continue;let t=Math.max(e.x0-c,s-e.x1,e.y0-(o+r.h/2),o-r.h/2-e.y1);l*=1-e.a*(1-j(4,20,t))}l*=1-a.bottom*j(n-84,n-60,o);let u=(s+c)/2;l>.05&&this.placed.some(e=>Math.abs(e.x-u)<(e.w+r.w)/2&&Math.abs(e.y-o)<(e.h+r.h)/2)&&(l=0),s<6||c>t-6||o<12||o>n-12?l=0:r.el.style.transform=`translate3d(${i.toFixed(1)}px, ${o.toFixed(1)}px, 0)`,l>.05&&this.placed.push({x:u,y:o,w:r.w,h:r.h})}let u=Math.round(l*100)/100;u!==r.shown&&(r.el.style.opacity=String(u),r.el.style.visibility=u>0?`visible`:`hidden`,r.shown=u)}}},ke=`
  varying float vT;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vT = uv.x;
    vec4 w = modelMatrix * vec4(position, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(modelMatrix) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`,Ae=`
  uniform vec3 uColor;
  uniform float uProgress;
  uniform float uAlpha;
  varying float vT;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    if (vT > uProgress) discard;
    vec3 v = normalize(cameraPosition - vW);
    float core = pow(abs(dot(normalize(vN), v)), 0.6);
    float head = smoothstep(uProgress - 0.12, uProgress, vT) * step(uProgress, 0.999);
    float a = (0.55 + 0.45 * core) * uAlpha;
    vec3 col = mix(uColor, vec3(1.0), head * 0.6);
    gl_FragColor = vec4(col * a, a);
  }
`,je=`
  uniform vec3 uColor;
  uniform float uAlpha;
  void main() { gl_FragColor = vec4(uColor * uAlpha, uAlpha); }
`,Y=class{group=new l;mat;ends;mid;constructor(t,n,r,i=7e-4){let s=E(t[0],t[1],1),c=E(n[0],n[1],1),l=s.angleTo(c),u=Math.min(.06,.32*l+.002),d=[];for(let e=0;e<=64;e++){let t=e/64,n=Me(s,c,t);d.push(n.multiplyScalar(1.0015+u*Math.sin(Math.PI*t)))}this.mid=d[32].clone(),this.mat=new e({vertexShader:ke,fragmentShader:Ae,uniforms:{uColor:{value:r},uProgress:{value:0},uAlpha:{value:0}},transparent:!0,depthWrite:!1,blending:2});let f=new C(new a(new o(d),160,i,8,!1),this.mat);f.renderOrder=4,this.group.add(f);let p=new e({vertexShader:`void main(){gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}`,fragmentShader:je,uniforms:{uColor:{value:r},uAlpha:{value:0}},transparent:!0,depthWrite:!1,blending:2}),m=i*2.6;this.ends=[d[0],d[64]].map(e=>{let t=new C(new x(m,12,8),p.clone());return t.position.copy(e),t.renderOrder=4,this.group.add(t),t}),this.group.visible=!1}set(e,t){let n=t>.001&&e>.001;this.group.visible=n,n&&(this.mat.uniforms.uProgress.value=e,this.mat.uniforms.uAlpha.value=t,this.ends[0].material.uniforms.uAlpha.value=t,this.ends[1].material.uniforms.uAlpha.value=t*Math.max(0,(e-.94)/.06))}};function Me(e,t,n){let r=e.angleTo(t);if(r<1e-6)return e.clone();let i=Math.sin(r);return e.clone().multiplyScalar(Math.sin((1-n)*r)/i).addScaledVector(t,Math.sin(n*r)/i)}var X=[new v(`#ffd60a`),new v(`#ff9f0a`),new v(`#ff453a`)];function Z(e,t,n,r){let{up:i,east:a,north:o}=D(e.lat,e.lon),s=a.clone().negate(),c=ie(e.km)*t,l=-e.bearing*w,u=s.clone().multiplyScalar(Math.cos(l)).addScaledVector(o,-Math.sin(l)),d=s.clone().multiplyScalar(Math.sin(l)).addScaledVector(o,Math.cos(l)),f=E(e.lat,e.lon,1+n);return r.makeBasis(u.multiplyScalar(c),i,d.multiplyScalar(c)),r.setPosition(f),r}var Ne=`
  attribute float aHeight;
  attribute float aLevel;
  attribute float aAlpha;
  varying float vY;
  varying float vLevel;
  varying float vAlpha;
  varying float vCap;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 p = position;
    p.y *= aHeight;
    vY = position.y;
    vCap = step(0.5, normal.y);
    vLevel = aLevel;
    vAlpha = aAlpha;
    mat4 m = modelMatrix * instanceMatrix;
    vec4 w = m * vec4(p, 1.0);
    vW = w.xyz;
    vN = normalize(mat3(m) * normal);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`,Pe=`
  uniform vec3 uC1;
  uniform vec3 uC2;
  uniform vec3 uC3;
  uniform float uGlobal;
  varying float vY;
  varying float vLevel;
  varying float vAlpha;
  varying float vCap;
  varying vec3 vN;
  varying vec3 vW;
  void main() {
    vec3 col = mix(uC1, uC2, clamp(vLevel - 1.0, 0.0, 1.0));
    col = mix(col, uC3, clamp(vLevel - 2.0, 0.0, 1.0));
    vec3 v = normalize(cameraPosition - vW);
    // (pow of a negative number is NaN, which blends as black: clamp every base)
    float edge = pow(clamp(1.0 - abs(dot(normalize(vN), v)), 0.0, 1.0), 1.2);
    float up = clamp(1.0 - vY, 0.0, 1.0);
    // a beam of light: dense at the ground, thinning to nothing at the top, brighter at its edges
    float fall = pow(up, 1.7);
    float body = fall * (0.22 + 0.95 * edge);
    float a = mix(body, 0.1 * up, vCap) * vAlpha * uGlobal;
    col = mix(col, vec3(1.0, 0.96, 0.88), (1.0 - vCap) * pow(up, 10.0) * 0.55);
    gl_FragColor = vec4(col * a, a);
  }
`,Fe=`
  uniform vec3 uC1;
  uniform vec3 uC2;
  uniform vec3 uC3;
  uniform float uGlobal;
  varying float vLevel;
  varying float vAlpha;
  varying float vR;
  void main() {
    vec3 col = mix(uC1, uC2, clamp(vLevel - 1.0, 0.0, 1.0));
    col = mix(col, uC3, clamp(vLevel - 2.0, 0.0, 1.0));
    float a = pow(1.0 - clamp(vR, 0.0, 1.0), 2.6) * 0.7 * vAlpha * uGlobal;
    gl_FragColor = vec4(col * a, a);
  }
`,Ie=`
  attribute float aLevel;
  attribute float aAlpha;
  attribute float aR;
  varying float vLevel;
  varying float vAlpha;
  varying float vR;
  void main() {
    vLevel = aLevel;
    vAlpha = aAlpha;
    vR = aR;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`;function Q(){let e=new te(1,6);e.rotateX(-Math.PI/2),e.rotateY(Math.PI/2);let t=e.getAttribute(`position`).count,n=new Float32Array(t);for(let e=1;e<t;e++)n[e]=1;return e.setAttribute(`aR`,new h(n,1)),e}var Le=class{mesh;glow;cells=[];slot=new Map;deg;tot;lvl;aHeight;aLevel;aAlpha;gLevel;gAlpha;frames;p=new t;heightScale=1;ds;flagged;worst;anchor;constructor(t){this.ds=t;let n=t.file;for(let e of n.jam)for(let t=0;t<e.i.length;t+=4){let n=e.i[t];this.slot.has(n)||(this.slot.set(n,this.cells.length),this.cells.push(n))}let r=Math.max(1,this.cells.length);this.frames=n.n,this.deg=new Float32Array(r*n.n),this.tot=new Float32Array(r*n.n),this.lvl=new Float32Array(r*n.n),n.jam.forEach((e,t)=>{for(let r=0;r<e.i.length;r+=4){let i=this.slot.get(e.i[r]);this.tot[i*n.n+t]=e.i[r+1],this.deg[i*n.n+t]=e.i[r+2],this.lvl[i*n.n+t]=e.i[r+3]}}),this.flagged=new Float32Array(r),this.worst=new Float32Array(r),this.anchor=new Float32Array(r);for(let e=0;e<this.cells.length;e++)for(let t=0;t<n.n;t++){let r=this.lvl[e*n.n+t];r>0&&this.flagged[e]++,this.worst[e]=Math.max(this.worst[e],r)}for(let e of n.incidents){if(e.type!==`jamming`)continue;let n=-1,r=1/0;this.cells.forEach((i,a)=>{let o=t.cells[i],s=(o.lat-e.lat)**2+((o.lon-e.lon)*Math.cos(e.lat*Math.PI/180))**2;s<r&&(r=s,n=a)}),n>=0&&(this.anchor[n]=Math.max(this.anchor[n],(e.end-e.start)/6e4))}let i=new m(1,1,1,6,1,!1);i.translate(0,.5,0);let a={uC1:{value:X[0]},uC2:{value:X[1]},uC3:{value:X[2]},uGlobal:{value:1}};this.mesh=new g(i,new e({vertexShader:Ne,fragmentShader:Pe,uniforms:a,transparent:!0,depthWrite:!1,blending:2}),r),this.glow=new g(Q(),new e({vertexShader:Ie,fragmentShader:Fe,uniforms:a,transparent:!0,depthWrite:!1,blending:2}),r);let o=new b;this.cells.forEach((e,n)=>{this.mesh.setMatrixAt(n,Z(t.cells[e],.74,8e-4,o)),this.glow.setMatrixAt(n,Z(t.cells[e],2.4,6e-4,o))});let s=e=>new u(new Float32Array(e),1).setUsage(y);this.aHeight=s(r),this.aLevel=s(r),this.aAlpha=s(r),this.gLevel=s(r),this.gAlpha=s(r),i.setAttribute(`aHeight`,this.aHeight),i.setAttribute(`aLevel`,this.aLevel),i.setAttribute(`aAlpha`,this.aAlpha),this.glow.geometry.setAttribute(`aLevel`,this.gLevel),this.glow.geometry.setAttribute(`aAlpha`,this.gAlpha);for(let e of[this.mesh,this.glow])e.frustumCulled=!1,e.count=this.cells.length;this.mesh.renderOrder=2,this.glow.renderOrder=1}value(e,t,n){let r=Math.max(0,Math.min(this.frames-1,Math.floor(n))),i=Math.min(this.frames-1,r+1),a=Math.max(0,Math.min(1,n-r));return e[t*this.frames+r]*(1-a)+e[t*this.frames+i]*a}summary(e,t){let n=this.cells.length,r=this.aHeight.array,i=this.aLevel.array,a=this.aAlpha.array,o=this.gLevel.array,s=this.gAlpha.array,c=Math.min(1,Math.max(0,(e-.25)/.75)),l=Math.min(1,e/.7);for(let e=0;e<n;e++){let n=(.005+.0016*Math.sqrt(this.flagged[e]))*this.heightScale;if(this.anchor[e]>0){let o=(.035+.06*Math.sqrt(this.anchor[e]/60))*this.heightScale;r[e]=n+(o-n)*c*c*(3-2*c),i[e]=1+(Math.max(1,this.worst[e])-1)*c,a[e]=t}else r[e]=n*(1-.6*l),i[e]=1,a[e]=t*.75*(1-l);o[e]=i[e],s[e]=a[e]}for(let e of[this.aHeight,this.aLevel,this.aAlpha,this.gLevel,this.gAlpha])e.needsUpdate=!0;this.mesh.material.uniforms.uGlobal.value=1,this.mesh.visible=this.glow.visible=t>.001}update(e,t,n,r=1){let i=H(this.ds,e),a=this.cells.length,o=this.aHeight.array,s=this.aLevel.array,c=this.aAlpha.array,l=this.gLevel.array,u=this.gAlpha.array;for(let e=0;e<a;e++){let a=this.value(this.lvl,e,i),d=this.value(this.deg,e,i),f=Math.min(1,a),p=n&&!n.has(this.cells[e])?1-.7*r:1;o[e]=(.012+.016*Math.sqrt(d))*this.heightScale*f,s[e]=Math.max(1,a),c[e]=f*t*p,l[e]=s[e],u[e]=c[e]}for(let e of[this.aHeight,this.aLevel,this.aAlpha,this.gLevel,this.gAlpha])e.needsUpdate=!0;this.mesh.material.uniforms.uGlobal.value=1,this.mesh.visible=this.glow.visible=t>.001}affected(e){let t=Math.round(H(this.ds,e)),n=0;for(let e=0;e<this.cells.length;e++)this.value(this.lvl,e,t)>=1&&(n+=this.value(this.deg,e,t));return Math.round(n)}pick(e,n,r,i,a,o,s=30){let c=Math.round(H(this.ds,r)),l=null,u=s,d=new t;for(let t=0;t<this.cells.length;t++){let r=this.value(this.lvl,t,c);if(r<1)continue;let s=this.ds.cells[this.cells[t]];if(E(s.lat,s.lon,1,this.p),d.copy(i.position).sub(this.p),d.dot(this.p)<=0)continue;this.p.project(i);let f=(this.p.x*.5+.5)*a,p=(-this.p.y*.5+.5)*o,m=Math.hypot(f-e,p-n);m<u&&(u=m,l={cell:this.cells[t],level:Math.round(r),lat:s.lat,lon:s.lon,degraded:Math.round(this.value(this.deg,t,c)),total:Math.round(this.value(this.tot,t,c))})}return l}},Re=`
  attribute float aKind;
  attribute float aAlpha;
  attribute float aR;
  varying float vKind;
  varying float vAlpha;
  varying float vR;
  void main() {
    vKind = aKind;
    vAlpha = aAlpha;
    vR = aR;
    gl_Position = projectionMatrix * viewMatrix * modelMatrix * instanceMatrix * vec4(position, 1.0);
  }
`,ze=`
  uniform float uPixelRatio;
  uniform vec2 uSize;
  uniform vec3 uAvoid; // left, right, top: keep the hatching out from behind the words
  uniform vec4 uBox; // and out of the words' own box (x0, y0, x1, y1 in buffer pixels)
  uniform float uBoxA;
  varying float vKind;
  varying float vAlpha;
  varying float vR;
  void main() {
    float edge = smoothstep(0.86, 0.97, vR);
    // no data: diagonal hatching in screen space, like the map; clean: a faint even fill
    float stripe = step(0.55, fract((gl_FragCoord.x + gl_FragCoord.y) / (6.0 * uPixelRatio)));
    float nd = (stripe * 0.72 + edge * 0.5);
    float clean = 0.07 + edge * 0.5;
    float a = mix(clean, nd, vKind) * vAlpha;
    vec2 q = gl_FragCoord.xy / uSize;
    a *= 1.0 - uAvoid.x * (1.0 - smoothstep(0.44, 0.54, q.x));
    a *= 1.0 - uAvoid.y * (1.0 - smoothstep(0.56, 0.46, q.x));
    a *= 1.0 - uAvoid.z * (1.0 - smoothstep(0.56, 0.46, q.y));
    vec2 out2 = max(uBox.xy - gl_FragCoord.xy, gl_FragCoord.xy - uBox.zw);
    float away = max(out2.x, out2.y);
    a *= 1.0 - uBoxA * (1.0 - smoothstep(0.0, 36.0 * uPixelRatio, away));
    vec3 col = mix(vec3(0.62, 0.78, 1.0), vec3(0.62, 0.62, 0.66), vKind);
    gl_FragColor = vec4(col, a);
  }
`,Be=class{mesh;aKind;aAlpha;frame=-1;lastAlpha=-1;ds;constructor(i,a){this.ds=i;let o=i.cells.length,s=Q();this.mesh=new g(s,new e({vertexShader:Re,fragmentShader:ze,uniforms:{uPixelRatio:{value:a},uSize:{value:new n(1,1)},uAvoid:{value:new t},uBox:{value:new r},uBoxA:{value:0}},transparent:!0,depthWrite:!1,blending:1}),Math.max(1,o));let c=new b;i.cells.forEach((e,t)=>this.mesh.setMatrixAt(t,Z(e,.97,4e-4,c))),this.aKind=new u(new Float32Array(Math.max(1,o)),1).setUsage(y),this.aAlpha=new u(new Float32Array(Math.max(1,o)),1).setUsage(y),s.setAttribute(`aKind`,this.aKind),s.setAttribute(`aAlpha`,this.aAlpha),this.mesh.count=o,this.mesh.frustumCulled=!1,this.mesh.renderOrder=1}update(e,t,n){let r=t>.001||n>.001;if(this.mesh.visible=r,!r)return;let i=Math.max(0,Math.min(this.ds.file.n-1,Math.round(H(this.ds,e)))),a=t*1e3+n;if(i===this.frame&&a===this.lastAlpha)return;this.frame=i,this.lastAlpha=a;let o=this.aKind.array,s=this.aAlpha.array;s.fill(0);let c=this.ds.file.jam[i];for(let e of c.c)o[e]=0,s[e]=t;for(let e of c.n)o[e]=1,s[e]=n;this.aKind.needsUpdate=!0,this.aAlpha.needsUpdate=!0}},Ve=`
  attribute vec3 aColor;
  attribute float aSize;
  attribute float aAlpha;
  uniform float uPixelRatio;
  uniform float uRefDist;
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    vec4 w = modelMatrix * vec4(position, 1.0);
    float d = length(cameraPosition - w.xyz);
    vColor = aColor;
    vAlpha = aAlpha;
    gl_PointSize = aSize * uPixelRatio * clamp(uRefDist / d, 0.85, 1.6);
    gl_Position = projectionMatrix * viewMatrix * w;
  }
`,He=`
  varying vec3 vColor;
  varying float vAlpha;
  void main() {
    float r = length(gl_PointCoord - 0.5) * 2.0;
    float core = 1.0 - smoothstep(0.16, 0.42, r);
    float halo = exp(-r * r * 5.0) * 0.55;
    float a = (core + halo) * vAlpha * (1.0 - smoothstep(0.9, 1.0, r));
    gl_FragColor = vec4(vColor * a, a);
  }
`,Ue={normal:new v(`#fff3df`),flagged:new v(`#ffd60a`),emergency:new v(`#ff453a`),headSize:7,trailSize:3,trailCount:24,trailStep:4,altitude:!0,maxVisible:900},We={normal:new v(`#64d2ff`),flagged:new v(`#b4ecff`),headSize:7.5,trailSize:2.6,trailCount:8,trailStep:18,altitude:!1,maxVisible:400},$=class{points;visible=[];pos;col;size;alpha;first;last;s={lat:0,lon:0,alt:0,flag:0,alpha:0};v=new t;cap;ds;tracks;style;constructor(t,n,r,i){this.ds=t,this.tracks=n,this.style=r,this.cap=r.maxVisible*(1+r.trailCount),this.pos=new Float32Array(this.cap*3),this.col=new Float32Array(this.cap*3),this.size=new Float32Array(this.cap),this.alpha=new Float32Array(this.cap),this.first=new Float32Array(n.map(e=>e.t[0])),this.last=new Float32Array(n.map(e=>e.t[e.t.length-1]));let a=new _,o=(e,t)=>new h(e,t).setUsage(y);a.setAttribute(`position`,o(this.pos,3)),a.setAttribute(`aColor`,o(this.col,3)),a.setAttribute(`aSize`,o(this.size,1)),a.setAttribute(`aAlpha`,o(this.alpha,1)),a.setDrawRange(0,0),this.points=new S(a,new e({vertexShader:Ve,fragmentShader:He,uniforms:{uPixelRatio:{value:i},uRefDist:{value:.5}},transparent:!0,depthWrite:!1,blending:2})),this.points.frustumCulled=!1,this.points.renderOrder=3}put(e,t,n,r,i,a,o){E(t,n,1.0012+(this.style.altitude?ae(r):0),this.v),this.pos[e*3]=this.v.x,this.pos[e*3+1]=this.v.y,this.pos[e*3+2]=this.v.z,this.col[e*3]=i.r,this.col[e*3+1]=i.g,this.col[e*3+2]=i.b,this.size[e]=a,this.alpha[e]=o}update(e,n,r=1,i,a=1){let o=this.points.geometry;if(this.visible.length=0,n<=.001){o.setDrawRange(0,0);return}let s=V(this.ds,e),c=this.style,l=0;for(let e=0;e<this.tracks.length;e++){if(s<this.first[e]-6||s>this.last[e]+30)continue;let o=this.tracks[e],u=B(o,s,this.s);if(!u)continue;if(l+1+c.trailCount>this.cap)break;let d=!!i&&i.has(o.id),f=i&&!d?1-(this.style.altitude?.75:.45)*a:1,p=o.emergency&&c.emergency?c.emergency:u.flag?c.flagged:c.normal,m=u.alpha*n*f;if(this.put(l,u.lat,u.lon,u.alt,p,c.headSize*(d?1+.7*a:1),m),this.visible.push({track:o,pos:new t(this.pos[l*3],this.pos[l*3+1],this.pos[l*3+2]),flag:u.flag}),l++,r>.01)for(let e=1;e<=c.trailCount;e++){let t=B(o,s-e*c.trailStep,this.s);if(!t)break;let i=(1-e/(c.trailCount+1))**1.6,a=t.flag?c.flagged:c.normal;this.put(l,t.lat,t.lon,t.alt,a,c.trailSize,t.alpha*i*.75*n*r*f),l++}}o.setDrawRange(0,l);for(let e of[`position`,`aColor`,`aSize`,`aAlpha`]){let t=o.getAttribute(e);t.clearUpdateRanges(),t.addUpdateRange(0,l*t.itemSize),t.needsUpdate=!0}}flaggedCount(){let e=0;for(let t of this.visible)e+=+!!t.flag;return e}};function Ge(e){let t=e.file,n=new Map(t.incidents.map(e=>[e.id,e])),r=t.facts.longest?n.get(t.facts.longest.id)??null:null,i=null,a=t.facts.jump?n.get(t.facts.jump.id):void 0;if(a?.ids?.length){let t=e.aircraft.find(e=>e.id===a.ids[0]),n=t?U(e,t,a.start-6e5,a.end+6e5):null;t&&n&&(i={inc:a,track:t,...n})}let o=t.incidents.filter(e=>e.type===`cross_domain`).sort((e,t)=>t.conf-e.conf)[0]??null,s=null,c=t.incidents.filter(e=>e.type===`spoof_sea`&&e.to).sort((e,t)=>(t.n??0)-(e.n??0))[0];if(c){let t=new Set(c.ids??[]);s={inc:c,tracks:e.ships.filter(e=>t.has(e.id)),to:c.to}}return{longest:r,longestCells:new Set(r?.cells??[]),jump:i,confirm:o,shipSpoof:s}}var Ke=new v(`#ff453a`),qe=new v(`#ff9f0a`),Je=class{renderer;scene=new i;camera=new s(30,1,.001,200);earth;labels;layers={};degraded=0;w=1;h=1;dpr;slowFrames=0;canvas;constructor(e,t){this.canvas=e,this.renderer=new ne({canvas:e,antialias:!0,alpha:!1,powerPreference:`high-performance`}),this.renderer.setClearColor(0,1),this.dpr=Math.min(window.devicePixelRatio||1,2),this.renderer.setPixelRatio(this.dpr),this.earth=new we(this.dpr),this.scene.add(this.earth.group),this.labels=new Oe(t),this.resize()}resize(){this.w=Math.max(1,this.canvas.clientWidth),this.h=Math.max(1,this.canvas.clientHeight),this.renderer.setSize(this.w,this.h,!1)}get size(){return{w:this.w,h:this.h}}addDataset(e){let t=e.file.ds,n=Ge(e),r=new $(e,e.aircraft,Ue,this.dpr),i=e.ships.length?new $(e,e.ships,We,this.dpr):null,a=new Le(e),o=new Be(e,this.dpr),s=n.jump?new Y(n.jump.from,n.jump.to,Ke,.0011):null,c=[];if(n.shipSpoof){let{inc:t,tracks:r}=n.shipSpoof;for(let i of r){let r=U(e,i,t.start-18e5,t.end+6e5,n.shipSpoof.to);r&&c.push(new Y(r.from,r.to,qe,9e-5))}}let l={ds:e,moments:n,air:r,ships:i,cols:a,tiles:o,jumpArc:s,shipArcs:c,focusAir:new Set(n.jump?[n.jump.track.id]:[]),focusShips:new Set(n.shipSpoof?.tracks.map(e=>e.id)??[])};this.scene.add(o.mesh,a.glow,a.mesh,r.points),i&&this.scene.add(i.points),s&&this.scene.add(s.group);for(let e of c)this.scene.add(e.group);return this.layers[t]=l,l}avoid={left:0,right:0,top:0,bottom:0,box:{x0:0,y0:0,x1:0,y1:0,a:0}};render(e,t,n=!1){let r=e.rig.sx;this.avoid.left=n?0:j(.03,.12,r),this.avoid.right=n?0:j(.03,.12,-r),this.avoid.bottom=e.hud,this.avoid.top=n?j(.04,.14,e.rig.sy):j(.15,.22,e.rig.sy),L(this.camera,e.rig,this.w,this.h),this.earth.update(this.camera.position);for(let t of[`real`,`latest`,`sim`]){let n=this.layers[t];if(!n)continue;let r=t===`sim`?e.sim:(1-e.sim)*(t===`latest`?e.latest:1-e.latest),i=t===`sim`?e.st:t===`latest`?e.lt:e.rt;n.air.update(i,e.air*r,e.trail,e.fAir>.01?n.focusAir:null,e.fAir),n.ships?.update(i,e.ships*r,e.trail,e.fShips>.01?n.focusShips:null,e.fShips),n.cols.heightScale=Math.min(1,Math.max(.3,e.rig.dist/.32)),e.tally>.001?n.cols.summary(e.tally,e.cols*r):n.cols.update(i,e.cols*r,e.fCells>.01?n.moments.longestCells:null,e.fCells),n.tiles.update(i,e.clean*r,e.gaps*r);let a=n.tiles.mesh.material.uniforms;this.renderer.getDrawingBufferSize(a.uSize.value),a.uAvoid.value.set(this.avoid.left,this.avoid.right,this.avoid.top);let o=this.avoid.box,s=this.renderer.getPixelRatio();a.uBox.value.set(o.x0*s,(this.h-o.y1)*s,o.x1*s,(this.h-o.y0)*s),a.uBoxA.value=o.a,n.jumpArc?.set(e.jump,r*Math.min(1,e.jump*4));for(let t of n.shipArcs)t.set(e.shipArcs,r*Math.min(1,e.shipArcs*3)*.9)}let i=e.sim>.5?this.layers.sim:e.latest>.5?this.layers.latest:this.layers.real;this.degraded=i?i.air.flaggedCount():0,this.labels.update(this.camera,this.w,this.h,e.labels,e.rig.dist,this.avoid),this.renderer.render(this.scene,this.camera),this.adapt(t)}adapt(e){e>.024&&e<.25?this.slowFrames++:this.slowFrames=Math.max(0,this.slowFrames-1),this.slowFrames>90&&this.dpr>1&&(this.dpr=Math.max(1,this.dpr-.25),this.renderer.setPixelRatio(this.dpr),this.resize(),this.slowFrames=0,this.scene.traverse(e=>{let t=e.material;t?.uniforms?.uPixelRatio&&(t.uniforms.uPixelRatio.value=this.dpr)}))}};export{re as S,oe as _,he as a,E as b,pe as c,M as d,ce as f,A as g,w as h,ge as i,ue as l,N as m,Y as n,ve as o,I as p,_e as r,ye as s,Je as t,L as u,se as v,j as x,k as y};