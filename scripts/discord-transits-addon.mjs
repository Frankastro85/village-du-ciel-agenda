/** Bulletin Village du Ciel — transits ISS, v2.
 * Aucun envoi Discord ni modification des calculs orbitaux.
 */
import {readFile} from 'node:fs/promises';
import {readUsableFeed,eventURL} from '../iss-transits/transits-feed-lib.mjs';

const TZ='Europe/Paris';

const formatDay=new Intl.DateTimeFormat('fr-FR',{
  timeZone:TZ,
  weekday:'long',
  day:'numeric',
  month:'long'
});

const formatHour=new Intl.DateTimeFormat('fr-FR',{
  timeZone:TZ,
  hour:'2-digit',
  minute:'2-digit'
});

const dateKey=new Intl.DateTimeFormat('en-CA',{
  timeZone:TZ,
  year:'numeric',
  month:'2-digit',
  day:'2-digit'
});

const parisDay=date=>{
  const p=Object.fromEntries(
    dateKey.formatToParts(date).map(x=>[x.type,x.value])
  );
  return `${p.year}-${p.month}-${p.day}`;
};

const addDays=(day,n)=>{
  const d=new Date(`${day}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate()+n);
  return d.toISOString().slice(0,10);
};

const oneDecimal=n=>new Intl.NumberFormat('fr-FR',{
  maximumFractionDigits:1
}).format(n);

const heading='TRANSITS ISS POSSIBLES';
const appUrl='https://allsky.villageduciel.fr/Agenda-Astro/Transit-ISS/';
const safety='Observation solaire exclusivement avec un filtre solaire certifié.';

const kind=e=>e.kind==='sun'?'☀️ Solaire':'🌙 Lunaire';

const key=e=>`${e.kind}|${Date.parse(e.timeUtc)}`;

const status=(e,now)=>
  parisDay(new Date(e.timeUtc))===parisDay(now)
    ?(
      Date.parse(e.timeUtc)<now.getTime()
        ?' · Transit terminé (prévision)'
        :' · À venir'
    )
    :'';

function where(e){
  return e.siteVisible
    ?'visible depuis le point de référence (à confirmer)'
    :e.bandDistanceKm===0
      ?'dans le couloir estimé autour du point de référence'
      :`bande à environ ${oneDecimal(e.bandDistanceKm)} km du point de référence`;
}

function transitLine(e,reference,now){

  const instant=new Date(e.timeUtc);

  const age=Number.isFinite(e.orbitAgeHours)
    ?` · TLE âgé de ${oneDecimal(e.orbitAgeHours)} h à la date du transit`
    :'';

  const past=Date.parse(e.timeUtc)<now.getTime();

  return `**${kind(e)} · ${formatDay.format(instant)} à ${formatHour.format(instant)}${status(e,now)}**\n`+
    `${where(e)}${age}.${past?'':' À revérifier avant déplacement.'}\n`+
    `[Carte et préparation](${eventURL(e,reference)})`;
}

function shortLine(e,now,showDate=false){

  const d=new Date(e.timeUtc);

  return `🛰️ **Transit ISS ${e.kind==='sun'?'solaire':'lunaire'}** · ${showDate?formatDay.format(d)+' à ':''}${formatHour.format(d)} · ${where(e)}${status(e,now)}`;
}

// ---------------------------------------------------------
// Validation du catalogue des transits
// ---------------------------------------------------------

function getFeed(rawFeed,now){

  // Conserver le contrôle de fraîcheur du flux
  // à l'heure réelle de publication.

  const feed=readUsableFeed(rawFeed,now);

  if(!feed||!Array.isArray(feed.events)){
    return null;
  }

  const today=parisDay(now);
  const last=addDays(today,7);

  const events=new Map(
    feed.events.map(e=>[key(e),e])
  );

  // Réexaminer les transits déjà passés aujourd'hui,
  // lorsqu'ils sont encore présents dans le catalogue JSON.

  for(const e of Array.isArray(rawFeed?.events)?rawFeed.events:[]){

    const t=Date.parse(e?.timeUtc);

    if(
      !Number.isFinite(t)||
      t>=now.getTime()||
      parisDay(new Date(t))!==today||
      events.has(key(e))
    ){
      continue;
    }

    // Ne pas contourner les critères de validation
    // du moteur partagé.

    try{

      const earlier=readUsableFeed(
        rawFeed,
        new Date(t-1)
      );

      const accepted=earlier?.events?.find(
        x=>key(x)===key(e)
      );

      if(accepted){
        events.set(key(accepted),accepted);
      }

    }catch{}
  }

  return {
    ...feed,
    events:[...events.values()]
      .filter(e=>{

        const t=Date.parse(e.timeUtc);

        if(!Number.isFinite(t)){
          return false;
        }

        const day=parisDay(new Date(t));

        return day>=today&&day<=last;

      })
      .sort(
        (a,b)=>Date.parse(a.timeUtc)-Date.parse(b.timeUtc)
      )
  };
}

// ---------------------------------------------------------
// Composants Discord
// ---------------------------------------------------------

const TXT=content=>({
  type:10,
  content
});

const CARD=(accent,content)=>({
  type:17,
  accent_color:accent,
  components:[TXT(content)]
});

function textParts(components){

  return components.flatMap(c=>
    c.type===10
      ?[c]
      :Array.isArray(c.components)
        ?textParts(c.components)
        :[]
  );
}

function componentCount(components){

  return components.reduce(
    (n,c)=>n+1+(
      Array.isArray(c.components)
        ?componentCount(c.components)
        :0
    ),
    0
  );
}

function insertAfterHeading(
  text,
  headingPattern,
  lines,
  emptyText
){

  if(!lines.length){
    return text;
  }

  const match=text.match(headingPattern);

  if(!match){
    return text;
  }

  const end=match.index+match[0].length;

  let rest=text.slice(end);

  if(emptyText){

    rest=rest.replace(
      new RegExp(
        '^\\n'+emptyText.replace(
          /[.*+?^${}()|[\]\\]/g,
          '\\$&'
        )
      ),
      ''
    );
  }

  return text.slice(0,end)+
    '\n'+lines.join('\n')+rest;
}

// ---------------------------------------------------------
// Intégration des transits dans le bulletin
// ---------------------------------------------------------

export function withTransits(payload,now,rawFeed){

  if(!payload||typeof payload!=='object'){
    return payload;
  }

  const feed=getFeed(rawFeed,now);

  if(!feed?.events?.length){
    return payload;
  }

  const today=parisDay(now);
  const tomorrow=addDays(today,1);
  const day3=addDays(today,3);

  const dayOf=e=>parisDay(new Date(e.timeUtc));

  const todayEvents=feed.events.filter(
    e=>dayOf(e)===today
  );

  const tomorrowEvents=feed.events.filter(
    e=>dayOf(e)===tomorrow
  );

  const laterEvents=feed.events.filter(
    e=>dayOf(e)>tomorrow&&dayOf(e)<=day3
  );

  // Conservation de la limite historique de quatre
  // transits détaillés dans le récapitulatif.

  const events=feed.events.slice(0,4);

  const intro=
    `Recherche dans un rayon de ${oneDecimal(feed.reference.radiusKm)} km autour des Herbiers. `+
    'Les heures et couloirs sont indicatifs et peuvent changer après une manœuvre de l’ISS.';

  const recap=
    `🛰️ **${heading} · 7 PROCHAINS JOURS**\n${intro}\n\n`+
    events.map(
      e=>transitLine(e,feed.reference,now)
    ).join('\n\n')+
    (
      feed.events.length>events.length
        ?`\n\nAutres transits : [consulter la carte](${appUrl}).`
        :''
    )+
    `\n\n_${safety}_`;

  // -------------------------------------------------------
  // Discord Components V2
  // -------------------------------------------------------

  if(
    Array.isArray(payload.components)&&
    (payload.flags&32768)===32768
  ){

    // Éviter une double intégration des transits.

    if(
      textParts(payload.components).some(
        t=>String(t.content||'').includes(heading)
      )
    ){
      return payload;
    }

    const components=structuredClone(
      payload.components
    );

    const texts=textParts(components);

    // -----------------------------------------------------
    // TRANSITS AUJOURD'HUI
    // -----------------------------------------------------

    if(todayEvents.length){

      const header=texts.find(
        t=>t.content.startsWith(
          '🔭 **BULLETIN ASTRONOMIQUE'
        )
      );

      if(header){

        header.content+=
          ` · ${todayEvents.length} transit${todayEvents.length>1?'s':''} ISS possible${todayEvents.length>1?'s':''} aujourd’hui`;
      }

      const tonight=texts.find(
        t=>t.content.startsWith(
          '🌌 **CE SOIR ET CETTE NUIT'
        )
      );

      if(tonight){

        tonight.content=tonight.content.replace(

          'Aucun phénomène ponctuel signalé aujourd’hui. Les planètes et autres cibles restent à consulter dans l’agenda.',

          'Aucun autre phénomène ponctuel inscrit au catalogue aujourd’hui. Transits ISS : voir ci-dessus.'

        );
      }

      const content=
        `✨ **À OBSERVER AUJOURD'HUI · TRANSITS ISS**\n${intro}\n\n`+
        todayEvents.map(
          e=>transitLine(e,feed.reference,now)
        ).join('\n\n')+
        `\n\n_${safety}_`;

      // Affichage prioritaire immédiatement après le titre.

      components.splice(
        1,
        0,
        CARD(0xf2a33a,content)
      );
    }

    // -----------------------------------------------------
    // TRANSITS DEMAIN
    // -----------------------------------------------------

    const next=texts.find(
      t=>t.content.startsWith('🔵 **DEMAIN')
    );

    if(next){

      next.content=insertAfterHeading(

        next.content,

        /^🔵 \*\*DEMAIN[^\n]*\*\*/,

        tomorrowEvents.map(
          e=>shortLine(e,now)
        ),

        'Aucun événement signalé dans le catalogue.'

      );

      // ---------------------------------------------------
      // TRANSITS DANS 2 À 3 JOURS
      // ---------------------------------------------------

      if(laterEvents.length){

        const lines=laterEvents.map(
          e=>shortLine(e,now,true)
        );

        if(
          next.content.includes(
            '**📆 Dans 2 à 3 jours**'
          )
        ){

          next.content=insertAfterHeading(

            next.content,

            /\*\*📆 Dans 2 à 3 jours\*\*/,

            lines

          );

        }else{

          const section=
            `**📆 Dans 2 à 3 jours**\n${lines.join('\n')}\n\n`;

          const marker=next.content.indexOf(
            '**⭐ Événements majeurs'
          );

          const note=next.content.indexOf(
            '_Les événements annoncés invisibles'
          );

          const i=
            marker>=0
              ?marker
              :note>=0
                ?note
                :next.content.length;

          next.content=
            next.content.slice(0,i)+
            section+
            next.content.slice(i);
        }
      }
    }

    // -----------------------------------------------------
    // RÉCAPITULATIF À 7 JOURS
    // -----------------------------------------------------

    // Conserver le lien général et les crédits
    // en dernière position.

    const footer=components.findLastIndex(
      c=>c?.type===10
    );

    components.splice(

      footer>=0?footer:components.length,

      0,

      CARD(0x6baed6,recap)

    );

    // -----------------------------------------------------
    // PROTECTION DES LIMITES DISCORD
    // -----------------------------------------------------

    if(

      componentCount(components)>40||

      textParts(components).some(
        t=>t.content.length>4000
      )

    ){

      console.warn(
        'ISS Discord : bulletin trop volumineux, conservation du bulletin initial et du récapitulatif si possible.'
      );

      const fallback=[
        ...payload.components
      ];

      const i=fallback.findLastIndex(
        c=>c?.type===10
      );

      fallback.splice(

        i>=0?i:fallback.length,

        0,

        CARD(0x6baed6,recap)

      );

      if(
        componentCount(fallback)>40||
        recap.length>4000
      ){

        return payload;
      }

      return {
        ...payload,
        components:fallback
      };
    }

    return {
      ...payload,
      components
    };
  }

  // -------------------------------------------------------
  // COMPATIBILITÉ ANCIEN FORMAT DISCORD
  // -------------------------------------------------------

  if(
    Array.isArray(payload.embeds)&&
    payload.embeds.length<10
  ){

    if(
      payload.embeds.some(
        e=>e?.title?.includes(
          'Transits possibles de l’ISS'
        )
      )
    ){

      return payload;
    }

    const fields=events.map(e=>({

      name:
        `${e.kind==='sun'?'☀️ Soleil':'🌙 Lune'} · ${formatDay.format(new Date(e.timeUtc))}`,

      value:
        transitLine(e,feed.reference,now),

      inline:false

    }));

    return {

      ...payload,

      embeds:[

        ...payload.embeds,

        {

          title:
            '🛰️ Transits possibles de l’ISS · 7 prochains jours',

          url:appUrl,

          description:
            `${intro} ${safety}`,

          color:0x6baed6,

          fields,

          footer:{
            text:
              'Complément facultatif · TLE CelesTrak · prévisions non garanties'
          }
        }
      ]
    };
  }

  return payload;
}

// ---------------------------------------------------------
// CHARGEMENT DU CATALOGUE
// ---------------------------------------------------------

export async function addTransitsToBulletin(
  payload,
  now=new Date(),
  options={}
){

  if(process.env.VDC_TRANSITS_DISCORD==='0'){
    return payload;
  }

  try{

    const raw=JSON.parse(

      await readFile(

        options.path||'docs/transits-iss.json',

        'utf8'

      )
    );

    return withTransits(
      payload,
      now,
      raw
    );

  }catch(error){

    console.warn(
      `Extension transits ISS ignorée (catalogue indisponible) : ${error.message}`
    );

    return payload;
  }
}
