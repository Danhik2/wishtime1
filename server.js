// WishTime: node server.js  →  http://localhost:3000
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto');
const DATA=path.join(__dirname,'data'),COVERS=path.join(DATA,'covers'),DB=path.join(DATA,'db.json');
fs.mkdirSync(COVERS,{recursive:true});
const db=fs.existsSync(DB)?JSON.parse(fs.readFileSync(DB)):{users:[],pages:[]};
const save=()=>{fs.writeFileSync(DB+'.tmp',JSON.stringify(db,null,1));fs.renameSync(DB+'.tmp',DB)};
const id=()=>crypto.randomBytes(9).toString('hex');
const hash=(p,s)=>crypto.scryptSync(p,s,32).toString('hex');
const addUser=(email,pass)=>{const salt=id(),u={id:id(),email,salt,hash:hash(pass,salt)};db.users.push(u);save();return u};
if(!db.users.length)addUser('demo@wishtime.ru','demo1234');
const ADMIN='admin@wishtime.ru';
if(!db.users.some(u=>u.email===ADMIN))addUser(ADMIN,'admin1234');
const sessions=new Map();
class Err extends Error{constructor(c,m){super(m);this.code=c}}
const need=(c,code,msg)=>{if(!c)throw new Err(code,msg)};
const text=(v,max,name)=>{v=String(v??'').trim();need(v,400,'Заполните поле «'+name+'»');need(v.length<=max,400,'Поле «'+name+'»: не больше '+max+' символов');return v};
const body=req=>new Promise((ok,no)=>{let a=[],n=0;req.on('data',d=>{n+=d.length;if(n<4e6)a.push(d)});req.on('end',()=>{if(n>=4e6)return no(new Err(413,'Файл слишком большой'));try{ok(JSON.parse(Buffer.concat(a)||'{}')||{})}catch{no(new Err(400,'Неверный запрос'))}})});
function saveCover(url){
  const b=Buffer.from(String(url).split(',')[1]||'','base64');
  const ext=b.subarray(0,3).toString('hex')==='ffd8ff'?'jpg':b.subarray(0,4).toString('hex')==='89504e47'?'png':b.toString('ascii',8,12)==='WEBP'?'webp':null;
  need(ext,400,'Обложка должна быть JPG, PNG или WEBP');
  need(b.length<=2e6,400,'Обложка больше 2 МБ');
  const name=id()+'.'+ext;fs.writeFileSync(path.join(COVERS,name),b);return name;
}
async function api(req,res,url){
  const m=req.method,p=url.split('/').slice(2);
  const sid=/sid=(\w+)/.exec(req.headers.cookie||'')?.[1];
  const user=db.users.find(u=>u.id===sessions.get(sid));
  const input=m==='GET'?{}:await body(req);
  if(m!=='GET')need((req.headers['content-type']||'').startsWith('application/json'),415,'Нужен JSON');
  const login=u=>{const s=id();sessions.set(s,u.id);res.setHeader('Set-Cookie',`sid=${s}; HttpOnly; SameSite=Strict; Path=/`);return{email:u.email}};
  if(p[0]==='register'&&m==='POST'){
    const email=text(input.email,80,'Почта').toLowerCase(),pass=String(input.password||'');
    need(/^\S+@\S+\.\S+$/.test(email),400,'Проверьте адрес почты');need(pass.length>=6,400,'Пароль от 6 символов');
    need(!db.users.some(u=>u.email===email),409,'Эта почта уже занята');return login(addUser(email,pass));
  }
  if(p[0]==='login'&&m==='POST'){
    const u=db.users.find(u=>u.email===String(input.email).trim().toLowerCase());
    need(u&&hash(String(input.password),u.salt)===u.hash,401,'Неверная почта или пароль');return login(u);
  }
  if(p[0]==='logout'){sessions.delete(sid);return{}}
  if(p[0]==='me')return{email:user?.email||null};
  if(p[0]==='public'){
    const page=db.pages.find(x=>x.slug===p[1]&&x.published);
    need(page,404,'Это поздравление недоступно');
    if(m==='POST'&&p[2]==='wishes'){
      page.wishes.push({id:id(),name:text(input.name,50,'Имя'),text:text(input.text,600,'Пожелание'),status:'pending',at:Date.now()});save();return{status:'pending'};
    }
    const{occasion,recipient,title,message,cover}=page;
    return{occasion,recipient,title,message,cover,wishes:page.wishes.filter(w=>w.status==='approved').map(({name,text})=>({name,text}))};
  }
  if(p[0]==='admin'){need(user,401,'Войдите');need(user.email===ADMIN,403,'Только для администратора');
    return{users:db.users.length,pages:db.pages.map(x=>({title:x.title,published:x.published,wishes:x.wishes.length,owner:db.users.find(u=>u.id===x.owner)?.email}))};
  }
  need(p[0]==='pages',404,'Не найдено');need(user,401,'Войдите в кабинет');
  if(!p[1]&&m==='GET')return db.pages.filter(x=>x.owner===user.id);
  let page;
  if(p[1]){page=db.pages.find(x=>x.id===p[1]);need(page,404,'Страница не найдена');need(page.owner===user.id,403,'Это чужая страница')}
  if(m==='GET')return page;
  if(p[2]==='publish'){page.published=input.published===true;save();return page}
  if(p[2]==='wishes'){
    const w=page.wishes.find(w=>w.id===p[3]);need(w,404,'Пожелание не найдено');
    need(['approved','rejected'].includes(input.status),400,'Неверный статус');w.status=input.status;save();return page;
  }
  const f={occasion:text(input.occasion,40,'Повод'),recipient:text(input.recipient,60,'Получатель'),title:text(input.title,100,'Заголовок'),message:text(input.message,2000,'Поздравление')};
  need(page?.cover||input.coverData,400,'Добавьте обложку');
  if(input.coverData)f.cover=saveCover(input.coverData);
  if(page)Object.assign(page,f);else db.pages.push(page={id:id(),slug:id(),owner:user.id,published:false,wishes:[],...f});
  save();return page;
}
const types={html:'text/html; charset=utf-8',jpg:'image/jpeg',png:'image/png',webp:'image/webp'};
http.createServer(async(req,res)=>{
  const url=req.url.split('?')[0];
  const send=(c,d,t='application/json')=>{res.writeHead(c,{'Content-Type':t,'Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});res.end(d)};
  try{
    if(url.startsWith('/api/'))return send(200,JSON.stringify(await api(req,res,url)));
    if(url.startsWith('/covers/')){
      const name=path.basename(url),sid=/sid=(\w+)/.exec(req.headers.cookie||'')?.[1];
      need(db.pages.some(p=>p.cover===name&&(p.published||p.owner===sessions.get(sid))),404,'Нет доступа');
      return send(200,fs.readFileSync(path.join(COVERS,name)),types[name.split('.').pop()]);
    }
    const file=url==='/logo.jpg'?'logo.jpg':'index.html';
    send(200,fs.readFileSync(path.join(__dirname,'public',file)),types[file.split('.')[1]]);
  }catch(e){if(!e.code||typeof e.code!=='number')console.error(e);send(typeof e.code==='number'?e.code:500,JSON.stringify({error:typeof e.code==='number'?e.message:'Ошибка сервера'}))}
}).listen(process.env.PORT||3000,()=>console.log('WishTime: http://localhost:'+(process.env.PORT||3000)));
