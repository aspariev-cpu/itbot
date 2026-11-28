require('dotenv').config();
const express = require('express');
const { Telegraf, Markup } = require('telegraf');
const { Pool } = require('pg');
const crypto = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const services = require('./public/services.json');
const {BOT_TOKEN, WEBAPP_URL, GROUP_ID, DATABASE_URL, PORT=3000, BRAND='Digital Solutions'}=process.env;
const requiredEnv = [
    'BOT_TOKEN',
    'WEBAPP_URL',
    'GROUP_ID',
    'DATABASE_URL',
    'ADMIN_IDS'
];

for (const key of requiredEnv) {
    console.log(`[ENV] ${key}: ${process.env[key]?.trim() ? 'OK' : 'MISSING'}`);
}

const missingEnv = requiredEnv.filter(
    key => !process.env[key]?.trim()
);

if (missingEnv.length > 0) {
    throw new Error(
        `Отсутствуют переменные: ${missingEnv.join(', ')}`
    );
}
if (!WEBAPP_URL.startsWith('https://')) throw new Error('WEBAPP_URL должен начинаться с https://');
const admins=new Set(process.env.ADMIN_IDS.split(',').map(x=>x.trim()).filter(Boolean));
const pool=new Pool({connectionString:DATABASE_URL, ...(process.env.DB_SSL==='true'?{ssl:{rejectUnauthorized:true}}:{})});
const bot=new Telegraf(BOT_TOKEN);
const app=express();
app.use(express.json({limit:'16kb'}));
app.use(express.static(path.join(__dirname,'public')));
const keyboard=()=>Markup.inlineKeyboard([[Markup.button.webApp('🚀 Открыть каталог услуг',WEBAPP_URL)],[Markup.button.callback('💬 Связаться с разработчиком','contact')]]);
const serviceName=id=>services.find(s=>s.id===id)?.name || 'Общая консультация';
const isAdmin=ctx=>String(ctx.chat?.id)===GROUP_ID && admins.has(String(ctx.from?.id));
function validate(raw){
 if(typeof raw!=='string'||raw.length>10000) throw Error('Нет данных Telegram');
 const p=new URLSearchParams(raw), hash=p.get('hash'); p.delete('hash');
 if(!hash||!/^[a-f0-9]{64}$/i.test(hash)) throw Error('Неверная подпись');
 const data=[...p.entries()].sort(([a],[b])=>a<b?-1:a>b?1:0).map(([k,v])=>`${k}=${v}`).join('\n');
 const secret=crypto.createHmac('sha256','WebAppData').update(BOT_TOKEN).digest();
 const expected=crypto.createHmac('sha256',secret).update(data).digest();
 if(!crypto.timingSafeEqual(expected,Buffer.from(hash,'hex'))) throw Error('Неверная подпись');
 const age=Date.now()/1000-Number(p.get('auth_date'));
 if(!Number.isFinite(age)||age>86400||age< -60) throw Error('Откройте приложение заново');
 const user=JSON.parse(p.get('user')); if(!Number.isSafeInteger(user?.id)||user.id<=0) throw Error('Нет пользователя'); return user;
}
async function ticket(user,service){
 const c=await pool.connect(); let topic;
 try {
 await c.query('BEGIN'); await c.query('SELECT pg_advisory_xact_lock($1::bigint)',[user.id]);
 const old=await c.query("SELECT * FROM tickets WHERE telegram_id=$1 AND status!='closed'",[user.id]);
 if(old.rows.length){await c.query('COMMIT');return {row:old.rows[0],existing:true};}
 const name=[user.first_name,user.last_name].filter(Boolean).join(' ').slice(0,100)||'Клиент';
 const r=await c.query('INSERT INTO tickets(telegram_id,name,username,service) VALUES($1,$2,$3,$4) RETURNING *',[user.id,name,user.username||null,service]);
 const row=r.rows[0];
 const t=await bot.telegram.createForumTopic(GROUP_ID,`#${row.id} · ${name}`.slice(0,120)); topic=t.message_thread_id;
 await c.query('UPDATE tickets SET thread_id=$1 WHERE id=$2',[topic,row.id]);
 await bot.telegram.sendMessage(GROUP_ID,`🔔 Новая заявка №${row.id}\nКлиент: ${name}\nTelegram: ${user.username?'@'+user.username:'без username'}\nУслуга: ${serviceName(service)}\n\nПишите в этой теме — бот доставит сообщения клиенту.`,{message_thread_id:topic,...Markup.inlineKeyboard([[Markup.button.callback('Взять в работу',`work:${row.id}`),Markup.button.callback('Закрыть',`close:${row.id}`)]])});
 await c.query('COMMIT');return {row:{...row,thread_id:topic},existing:false};
 } catch(e){await c.query('ROLLBACK').catch(()=>{});if(topic)await bot.telegram.deleteForumTopic(GROUP_ID,topic).catch(()=>{});throw e;}finally{c.release();}
}
const welcome='✅ Ваша заявка принята!\n\nБлагодарим за интерес к нашим услугам. Пожалуйста, ожидайте ответа разработчика.\n\nВы можете уже сейчас описать задачу, отправить фотографии, документы или голосовые сообщения прямо сюда.';
async function notify(user,result){await bot.telegram.sendMessage(user.id,result.existing?`У вас уже есть открытая заявка №${result.row.id}. Напишите сюда, чтобы продолжить обсуждение.`:welcome);}
app.get('/api/config',(_,res)=>res.json({brand:BRAND}));
app.get('/health',(_,res)=>res.json({ok:true}));
app.post('/api/tickets',async(req,res)=>{
 let user;try{user=validate(req.body.initData);}catch(e){return res.status(401).json({error:'Откройте приложение через Telegram.'});}
 const service=req.body.service;if(service!=='general'&&!services.some(s=>s.id===service))return res.status(400).json({error:'Неизвестная услуга'});
 try{const result=await ticket(user,service);let notified=true;try{await notify(user,result);}catch(e){notified=false;console.error('notify:',e.message);}res.json({ok:true,id:result.row.id,existing:result.existing,notified});}catch(e){console.error(e);res.status(500).json({error:'Не удалось создать заявку. Попробуйте позже.'});}
});
bot.start(async ctx=>{if(ctx.chat.type!=='private')return;const caption=`Добро пожаловать в ${BRAND}!\n\nСоздаём CRM-системы, сайты и ботов. Автоматизируем ваш бизнес.\n\nВыберите готовое решение или закажите индивидуальную разработку.`;const banner=path.join(__dirname,'public/media/welcome.png');if(fs.existsSync(banner))await ctx.replyWithPhoto({source:banner},{caption,...keyboard()});else await ctx.reply(caption,keyboard());});
bot.command('menu',ctx=>{if(ctx.chat.type==='private')return ctx.reply('Каталог услуг',keyboard());});
bot.command('id',ctx=>ctx.reply(`Ваш ID: ${ctx.from.id}\nID чата: ${ctx.chat.id}`));
bot.action('contact',async ctx=>{await ctx.answerCbQuery();if(ctx.chat.type!=='private')return;try{await notify(ctx.from,await ticket(ctx.from,'general'));}catch(e){console.error(e);await ctx.reply('Не удалось создать заявку. Попробуйте позже.');}});
bot.action(/^(work|close):(\d+)$/,async ctx=>{
 if(!isAdmin(ctx))return ctx.answerCbQuery('Нет доступа',{show_alert:true});
 const status=ctx.match[1]==='work'?'working':'closed';
 const r=await pool.query("UPDATE tickets SET status=$1,updated_at=now() WHERE id=$2 AND thread_id=$3 AND status!='closed' AND ($1='closed' OR status='new') RETURNING *",[status,ctx.match[2],ctx.callbackQuery.message.message_thread_id]);
 if(!r.rows.length)return ctx.answerCbQuery('Статус уже изменён');
 const row=r.rows[0];await ctx.answerCbQuery('Статус обновлён');
 await bot.telegram.sendMessage(row.telegram_id,status==='working'?'👨‍💻 Разработчик взял вашу заявку в работу.':'✅ Ваша заявка закрыта. Для нового обращения используйте /menu.').catch(console.error);
 await ctx.editMessageReplyMarkup(status==='working'?Markup.inlineKeyboard([[Markup.button.callback('Закрыть',`close:${row.id}`)]]).reply_markup:{inline_keyboard:[]}).catch(()=>{});
 await ctx.reply(status==='working'?'Заявка в работе.':'Заявка закрыта.',{message_thread_id:row.thread_id});
});
bot.on('message',async ctx=>{
 if(ctx.message.text?.startsWith('/'))return;
 if(ctx.chat.type==='private'){
 const r=await pool.query("SELECT * FROM tickets WHERE telegram_id=$1 AND status!='closed'",[ctx.from.id]);
 if(!r.rows.length)return ctx.reply('Для начала выберите услугу или свяжитесь с разработчиком.',keyboard());
 try{await bot.telegram.copyMessage(GROUP_ID,ctx.chat.id,ctx.message.message_id,{message_thread_id:r.rows[0].thread_id});}catch(e){console.error(e);await ctx.reply('Не удалось передать сообщение. Попробуйте отправить его ещё раз.');}
 }else if(isAdmin(ctx)&&ctx.message.message_thread_id&&!ctx.from.is_bot){
 const r=await pool.query("SELECT * FROM tickets WHERE thread_id=$1 AND status!='closed'",[ctx.message.message_thread_id]);if(!r.rows.length)return;
 try{await bot.telegram.copyMessage(r.rows[0].telegram_id,ctx.chat.id,ctx.message.message_id);}catch(e){console.error(e);await ctx.reply('⚠️ Не удалось доставить сообщение клиенту.',{message_thread_id:ctx.message.message_thread_id});}
 }
});
bot.catch((e)=>console.error('Telegram:',e));
async function main(){await pool.query(`CREATE TABLE IF NOT EXISTS tickets(id BIGSERIAL PRIMARY KEY,telegram_id BIGINT NOT NULL,name TEXT NOT NULL,username TEXT,service TEXT NOT NULL,thread_id BIGINT UNIQUE,status TEXT NOT NULL DEFAULT 'new' CHECK(status IN ('new','working','closed')),created_at TIMESTAMPTZ NOT NULL DEFAULT now(),updated_at TIMESTAMPTZ NOT NULL DEFAULT now());CREATE UNIQUE INDEX IF NOT EXISTS tickets_one_open ON tickets(telegram_id) WHERE status!='closed';`);await bot.telegram.getMe();app.listen(PORT,()=>console.log('HTTP port',PORT));bot.launch().catch(e=>{console.error(e);process.exit(1);});}
main().catch(e=>{console.error(e);process.exit(1);});
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>{try{bot.stop(signal);}catch{}pool.end().finally(()=>process.exit(0));});
