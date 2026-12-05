/* Generador de prompts para transcribir/analizar la grabación con cualquier IA (ChatGPT, Gemini, Claude…). */
/** Texto del prompt en el idioma de Chrome: español si la interfaz está en español, si no inglés. */
const _P = (es, en) => (typeof IS_ES === 'undefined' || IS_ES ? es : en);

const PROMPT_PURPOSES = ['summary', 'todo', 'minutes', 'coaching', 'transcript']
  .map((id) => ({ id, label: _t('pp_' + id), hint: _t('pp_' + id + 'Hint') }));

function fmtClock(sec) {
  sec = Math.max(0, Math.round(sec));
  const h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = sec % 60;
  const p = (n) => String(n).padStart(2, '0');
  return h ? `${h}:${p(m)}:${p(s)}` : `${p(m)}:${p(s)}`;
}

/** Reduce el mapa de voz a un máximo de líneas: si hay demasiados turnos, agrupa en ventanas
 *  de tiempo etiquetadas con quien habló más en cada una (o "both" si fue conversación cruzada). */
function compactVoice(voice, maxLines = 120) {
  const segs = (voice || []).map((v) => ({ ...v }));
  if (segs.length <= maxLines) return segs;
  const total = segs[segs.length - 1].end;
  let win = 5;
  while (total / win > maxLines) win += 5;
  const out = [];
  for (let t = 0; t < total; t += win) {
    let me = 0, others = 0;
    for (const v of segs) {
      const ov = Math.min(v.end, t + win) - Math.max(v.start, t);
      if (ov > 0) { if (v.who === 'me') me += ov; else others += ov; }
    }
    if (me + others < win * 0.15) continue; // ventana casi en silencio
    const who = me > 0 && others > 0 && Math.min(me, others) / (me + others) > 0.3 ? 'both' : me >= others ? 'me' : 'others';
    const prev = out[out.length - 1];
    if (prev && prev.who === who && prev.end >= t) prev.end = t + win;
    else out.push({ who, start: t, end: Math.min(total, t + win) });
  }
  return out.slice(0, maxLines);
}

/** Igual que compactVoice pero para etiquetas arbitrarias (nombres). */
function compactLabeled(segsIn, maxLines = 150) {
  const segs = (segsIn || []).slice().sort((a, b) => a.start - b.start);
  if (segs.length <= maxLines) return segs;
  const total = Math.max(...segs.map((s) => s.end));
  let win = 5;
  while (total / win > maxLines) win += 5;
  const out = [];
  for (let t = 0; t < total; t += win) {
    const acc = {};
    for (const v of segs) {
      const ov = Math.min(v.end, t + win) - Math.max(v.start, t);
      if (ov > 0) acc[v.who] = (acc[v.who] || 0) + ov;
    }
    const ranked = Object.entries(acc).sort((a, b) => b[1] - a[1]);
    const sum = ranked.reduce((a, [, x]) => a + x, 0);
    if (!ranked.length || sum < win * 0.15) continue;
    const who = ranked[1] && ranked[1][1] / sum > 0.3 ? `${ranked[0][0]} ${_P('y', 'and')} ${ranked[1][0]}` : ranked[0][0];
    const prev = out[out.length - 1];
    if (prev && prev.who === who && prev.end >= t) prev.end = t + win;
    else out.push({ who, start: t, end: Math.min(total, t + win) });
  }
  return out.slice(0, maxLines);
}

/** Limpia los subtítulos: Meet va ampliando el mismo bloque, así que se quedan las versiones más completas. */
function cleanCaptions(caps) {
  const out = [];
  for (const c of (caps || []).slice().sort((a, b) => a.t - b.t)) {
    const text = String(c.text || '').replace(/\s+/g, ' ').trim();
    if (!text) continue;
    const prev = out[out.length - 1];
    if (prev && prev.name === c.name && (text.startsWith(prev.text) || prev.text.startsWith(text) || prev.text.includes(text))) {
      if (text.length > prev.text.length) prev.text = text;
      continue;
    }
    out.push({ name: c.name || _P('¿?', '?'), text, t: c.t || 0 });
  }
  return out;
}

function captionsToText(rec) {
  return cleanCaptions(rec.captions).map((c) => `[${fmtClock(c.t)}] ${c.name}: ${c.text}`).join('\n');
}

/** Instrucciones del "Paso 2" para cada propósito (lo que el usuario puede editar). */
function purposeInstructions(purpose, userName) {
  const me = (userName || '').trim();
  const meLabel = me || _P('Yo', 'Me');
  const L = [];
  switch (purpose) {
    case 'summary':
      L.push(_P('Un resumen general con este formato:', 'A general summary with this format:'));
      L.push(_P('1. **Resumen ejecutivo** (3–5 líneas): de qué se trató y a qué se llegó.', '1. **Executive summary** (3–5 lines): what it was about and what was concluded.'));
      L.push(_P('2. **Temas tratados**: viñetas con los puntos clave de cada tema, en el orden en que se hablaron, con su marca de tiempo.', '2. **Topics covered**: bullets with the key points of each topic, in the order they were discussed, with their timestamp.'));
      L.push(_P('3. **Decisiones tomadas**.', '3. **Decisions made**.'));
      L.push(_P('4. **Pendientes**: quién hace qué y para cuándo (si se dijo).', '4. **To-dos**: who does what and by when (if it was said).'));
      L.push(_P('5. **Preguntas abiertas o riesgos** que quedaron sin resolver.', '5. **Open questions or risks** that were left unresolved.'));
      L.push(_P('6. **Datos importantes** mencionados (cifras, fechas, nombres, herramientas, precios).', '6. **Important data** mentioned (figures, dates, names, tools, prices).'));
      break;
    case 'todo':
      L.push(_P('Una lista de pendientes accionable:', 'An actionable to-do list:'));
      L.push(_P('- Agrupa por responsable, empezando por **mis pendientes** (' + meLabel + ').', '- Group by owner, starting with **my to-dos** (' + meLabel + ').'));
      L.push(_P('- Cada tarea en formato: `- [ ] Verbo + tarea concreta — Responsable — Fecha límite (o "sin fecha") — Prioridad Alta/Media/Baja — [mm:ss]`.', '- Each task in the format: `- [ ] Verb + concrete task — Owner — Due date (or "no date") — Priority High/Medium/Low — [mm:ss]`.'));
      L.push(_P('- Si una tarea se mencionó sin responsable claro, ponla en "Sin asignar" y sugiere a quién le corresponde.', '- If a task was mentioned without a clear owner, put it under "Unassigned" and suggest who it belongs to.'));
      L.push(_P('- Al final, una sección **Seguimientos** con lo que debo confirmar o preguntar a otros.', '- At the end, a **Follow-ups** section with what I need to confirm or ask others.'));
      L.push(_P('- No incluyas tareas que no se hayan mencionado o deducido claramente de la conversación.', '- Do not include tasks that were not mentioned or clearly inferred from the conversation.'));
      break;
    case 'minutes':
      L.push(_P('Una minuta lista para enviar por correo a los participantes, en tono profesional y cordial, en texto plano (sin tablas, listas simples), con esta estructura:', 'Meeting minutes ready to email to the participants, in a professional and friendly tone, in plain text (no tables, simple lists), with this structure:'));
      L.push(_P('- **Asunto:** propuesto, breve y claro.', '- **Subject:** proposed, short and clear.'));
      L.push(_P('- Saludo breve.', '- Short greeting.'));
      L.push(_P('- **Objetivo de la reunión** (1–2 líneas).', '- **Meeting goal** (1–2 lines).'));
      L.push(_P('- **Asistentes.**', '- **Attendees.**'));
      L.push(_P('- **Puntos tratados:** resumen breve por tema.', '- **Points discussed:** short summary per topic.'));
      L.push(_P('- **Acuerdos:** numerados; cada uno con responsable y fecha compromiso.', '- **Agreements:** numbered; each with an owner and a committed date.'));
      L.push(_P('- **Próximos pasos** y, si se mencionó, **fecha de la próxima reunión**.', '- **Next steps** and, if mentioned, **date of the next meeting**.'));
      L.push(_P('- Cierre pidiendo confirmar o corregir los acuerdos, y firma con mi nombre', '- Closing asking to confirm or correct the agreements, and sign with my name') + (me ? ` (${me})` : '') + '.');
      L.push(_P('Marca con "(por confirmar)" cualquier acuerdo, fecha o responsable que no haya quedado explícito.', 'Mark with "(to be confirmed)" any agreement, date or owner that was not made explicit.'));
      break;
    case 'coaching':
      L.push(_P(`Analiza cómo conduje yo (${meLabel}) la llamada y dame recomendaciones concretas para mejorar:`, `Analyze how I (${meLabel}) led the call and give me concrete recommendations to improve:`));
      L.push(_P('1. **Resultado de la llamada**: ¿se cumplió el objetivo? ¿quedaron próximos pasos claros?', '1. **Outcome of the call**: was the goal met? Were clear next steps agreed?'));
      L.push(_P('2. **Evaluación del 1 al 10** en: claridad al comunicar, escucha activa, calidad de las preguntas, manejo del tiempo, manejo de objeciones o desacuerdos, cierre y compromisos. Una línea de justificación por cada una.', '2. **Score from 1 to 10** on: clarity when communicating, active listening, quality of the questions, time management, handling of objections or disagreements, closing and commitments. One line of justification for each.'));
      L.push(_P('3. **Balance de participación**: comenta el tiempo de habla y si hablé de más o de menos.', '3. **Participation balance**: comment on talk time and whether I talked too much or too little.'));
      L.push(_P('4. **3 cosas que hice bien**, citando el momento [mm:ss].', '4. **3 things I did well**, citing the moment [mm:ss].'));
      L.push(_P('5. **3 cosas a mejorar**: para cada una cita el momento [mm:ss], lo que dije y **una frase alternativa** que habría funcionado mejor.', '5. **3 things to improve**: for each, cite the moment [mm:ss], what I said and **an alternative phrase** that would have worked better.'));
      L.push(_P('6. **Señales del otro lado** que pude haber aprovechado (dudas, interés, objeciones no resueltas).', '6. **Signals from the other side** I could have taken advantage of (doubts, interest, unresolved objections).'));
      L.push(_P('7. **Checklist breve** para mi próxima llamada de este tipo.', '7. **Short checklist** for my next call of this kind.'));
      L.push(_P('Sé directo y específico; evita consejos genéricos.', 'Be direct and specific; avoid generic advice.'));
      break;
    case 'transcript':
      L.push(_P('Solo la transcripción completa y limpia del Paso 1 (sin muletillas repetitivas, pero sin cambiar el sentido), con hablante y marca de tiempo en cada intervención. No agregues resumen ni temas.', 'Only the complete, clean transcript from Step 1 (without repetitive filler words, but without changing the meaning), with speaker and timestamp on each turn. Do not add a summary or topics.'));
      break;
  }
  return L.join('\n');
}

function buildAIPrompt(rec, opts = {}) {
  const purpose = opts.purpose || 'summary';
  const me = (opts.userName || '').trim();
  const meLabel = me || _P('Yo', 'Me');
  const participants = (opts.participants || []).map((s) => s.trim()).filter(Boolean);
  const context = (opts.context || '').trim();
  const duration = rec.sampleRate ? rec.samples / rec.sampleRate : 0;
  const date = new Date(rec.startedAt).toLocaleString(DATE_LOCALE, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const talk = rec.talk || {};
  const talkTotal = (talk.me || 0) + (talk.others || 0);
  const voice = compactVoice(rec.voice);
  const includeTranscript = purpose === 'transcript' || !!opts.includeTranscript;
  // Si viene transcriptText, la IA recibe texto (no audio): p. ej. Claude, que no acepta audio.
  const transcriptText = (opts.transcriptText || '').trim();
  const raw = !!opts.transcriptRaw; // transcripción sin hablantes (OpenAI)

  const L = [];
  L.push(transcriptText
    ? _P('Eres un asistente experto en analizar reuniones de trabajo. Abajo tienes la transcripción automática de una videollamada, generada por IA a partir del audio. Léela completa antes de responder.', 'You are an assistant who is an expert at analyzing work meetings. Below is the automatic transcript of a video call, generated by AI from the audio. Read it in full before answering.')
    : _P('Eres un asistente experto en analizar reuniones de trabajo. Te adjunto el audio de una videollamada (archivo de audio). Escúchalo completo antes de responder.', 'You are an assistant who is an expert at analyzing work meetings. Attached is the audio of a video call (audio file). Listen to it in full before answering.'));
  L.push('');
  L.push(_P('## Datos de la llamada', '## Call details'));
  L.push(`- ${_P('Título', 'Title')}: ${rec.title || _P('Llamada', 'Call')}`);
  L.push(`- ${_P('Fecha', 'Date')}: ${date}`);
  L.push(`- ${_P('Duración', 'Duration')}: ${fmtClock(duration)}`);
  L.push(_P(`- Quién grabó: ${me ? me : 'yo'} (mi voz entra por el micrófono)`, `- Recorded by: ${me ? me : 'me'} (my voice comes in through the microphone)`));
  if (participants.length) L.push(_P(`- Participantes: ${participants.join(', ')} (lista detectada automáticamente; puede estar incompleta)`, `- Participants: ${participants.join(', ')} (list detected automatically; it may be incomplete)`));
  if (talkTotal > 0) {
    const pMe = Math.round(((talk.me || 0) / talkTotal) * 100);
    L.push(_P(`- Tiempo de habla aproximado: ${meLabel} ${pMe}% · resto de participantes ${100 - pMe}%`, `- Approximate talk time: ${meLabel} ${pMe}% · other participants ${100 - pMe}%`));
  }
  if (context) L.push(_P(`- Contexto adicional: ${context}`, `- Additional context: ${context}`));
  L.push('');

  const speakers = compactLabeled(rec.speakers);
  const captions = opts.includeCaptions === false ? [] : cleanCaptions(rec.captions);

  if (speakers.length) {
    L.push(_P('## Quién habla, por nombre (detectado en Google Meet)', '## Who is speaking, by name (detected in Google Meet)'));
    L.push(_P('Tramos en los que Meet marcó a cada persona como hablando (indicador de audio de su recuadro). Puede haber pequeños desfases o huecos; úsalo para atribuir las intervenciones a la persona correcta:', 'Stretches in which Meet marked each person as speaking (audio indicator on their tile). There may be small offsets or gaps; use it to attribute each turn to the right person:'));
    const st = rec.speakerTalk || {};
    const tot = Object.values(st).reduce((a, b) => a + b, 0);
    if (tot > 0) {
      const share = Object.entries(st).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${Math.round((v / tot) * 100)}%`).join(' · ');
      L.push(_P(`Tiempo de habla por persona: ${share}`, `Talk time per person: ${share}`));
    }
    for (const v of speakers) L.push(`[${fmtClock(v.start)}–${fmtClock(v.end)}] ${v.who}`);
    if ((rec.speakers || []).length > speakers.length) L.push(_P('(simplificado: agrupado por bloques de tiempo según quién habló más)', '(simplified: grouped into time blocks by who spoke the most)'));
    L.push('');
  }

  if (captions.length) {
    L.push(_P('## Subtítulos automáticos de Google Meet (con nombre de quien habla)', '## Google Meet automatic captions (with the speaker\'s name)'));
    L.push(_P('Son un borrador generado en vivo por Meet: los nombres son fiables, pero el texto puede tener errores. Contrástalo con el audio.', 'They are a draft generated live by Meet: the names are reliable, but the text may have errors. Check it against the audio.'));
    for (const c of captions) L.push(`[${fmtClock(c.t)}] ${c.name}: ${c.text}`);
    L.push('');
  }

  if (voice.length && !speakers.length) {
    L.push(_P('## Mapa de quién habla (medido por la grabadora)', '## Speaker map (measured by the recorder)'));
    L.push(_P(`La grabación mezcla mi micrófono con el audio de la llamada. Estos tramos indican cuándo hablaba "${meLabel}" y cuándo hablaba alguien del otro lado ("Otros"; no distingue entre personas). Úsalos para atribuir correctamente las intervenciones:`, `The recording mixes my microphone with the call audio. These stretches show when "${meLabel}" was speaking and when someone on the other side was speaking ("Others"; it does not tell people apart). Use them to attribute each turn correctly:`));
    for (const v of voice) L.push(`[${fmtClock(v.start)}–${fmtClock(v.end)}] ${v.who === 'me' ? meLabel : v.who === 'both' ? _P(`${meLabel} y Otros (conversación cruzada)`, `${meLabel} and Others (crosstalk)`) : _P('Otros', 'Others')}`);
    if ((rec.voice || []).length > voice.length) L.push(_P('(mapa simplificado: agrupado por bloques de tiempo según quién habló más)', '(simplified map: grouped into time blocks by who spoke the most)'));
    L.push('');
  }

  if (transcriptText) {
    L.push(_P('## Transcripción automática', '## Automatic transcript'));
    L.push(raw
      ? _P('Esta transcripción NO distingue quién habla y las marcas [mm:ss] son aproximadas. Atribuye cada intervención usando los datos de Meet y el mapa de quién habla de arriba, y el contexto de la conversación.', 'This transcript does NOT tell who is speaking and the [mm:ss] marks are approximate. Attribute each turn using the Meet data and the speaker map above, and the context of the conversation.')
      : _P('Ya incluye hablantes y marcas de tiempo; puede tener errores de reconocimiento.', 'It already includes speakers and timestamps; it may have recognition errors.'));
    L.push(_P('<<<TRANSCRIPCION', '<<<TRANSCRIPT'));
    L.push(transcriptText);
    L.push(_P('TRANSCRIPCION>>>', 'TRANSCRIPT>>>'));
    L.push('');
    if (includeTranscript) {
      L.push(_P('## Paso 1 — Transcripción con hablantes', '## Step 1 — Transcript with speakers'));
      L.push(_P(`Entrega la transcripción limpia y completa, con "${meLabel}" para mi voz y el nombre de cada participante cuando se pueda saber (si no, "Participante 1", "Participante 2"… de forma consistente), y [mm:ss] en cada cambio de hablante.`, `Deliver the clean, complete transcript, with "${meLabel}" for my voice and each participant's name when it can be known (if not, "Participant 1", "Participant 2"… consistently), and [mm:ss] at each change of speaker.`));
      L.push('');
    }
  } else {
    L.push(_P('## Paso 1 — Transcripción', '## Step 1 — Transcript'));
    if (captions.length) L.push(_P('Usa los subtítulos de Meet como base (sobre todo para saber quién habla) y corrígelos con lo que realmente se oye en el audio.', 'Use the Meet captions as a base (especially to know who is speaking) and correct them with what is actually heard in the audio.'));
    L.push(_P(`Transcribe la conversación identificando a cada hablante. Usa "${meLabel}" para mi voz y, para los demás, su nombre ${speakers.length || captions.length ? 'según los datos de Meet de arriba' : 'si se menciona o se deduce por contexto'}${participants.length ? ' (apóyate en la lista de participantes)' : ''}; si no se puede saber, "Participante 1", "Participante 2", etc., de forma consistente. Agrega la marca de tiempo [mm:ss] en cada cambio de hablante. Marca como [inaudible] lo que no se entienda; no lo inventes.`, `Transcribe the conversation identifying each speaker. Use "${meLabel}" for my voice and, for the others, their name ${speakers.length || captions.length ? 'according to the Meet data above' : 'if it is mentioned or can be inferred from context'}${participants.length ? ' (use the participant list)' : ''}; if it cannot be known, "Participant 1", "Participant 2", etc., consistently. Add the [mm:ss] timestamp at each change of speaker. Mark anything that cannot be understood as [inaudible]; do not make it up.`));
    L.push(includeTranscript
      ? _P('Incluye la transcripción completa en tu respuesta.', 'Include the full transcript in your answer.')
      : _P('No muestres la transcripción completa: úsala solo como base para el Paso 2.', 'Do not show the full transcript: use it only as the basis for Step 2.'));
    L.push('');
  }

  L.push(_P('## Paso 2 — Lo que necesito', '## Step 2 — What I need'));
  const instr = (opts.instructions || '').trim();
  L.push(instr || purposeInstructions(purpose, me));
  const extra = (opts.extra || '').trim();
  if (extra) {
    L.push('');
    L.push(_P('## Indicaciones adicionales del usuario (tienen prioridad)', '## Additional user instructions (they take priority)'));
    L.push(extra);
  }
  L.push('');
  L.push(_P('## Reglas', '## Rules'));
  L.push(_P('- Responde en español.', '- Respond in English.'));
  L.push(_P(`- Basa todo únicamente en lo que se dice en ${transcriptText ? 'la llamada' : 'el audio'}; no inventes nombres, fechas ni acuerdos.`, `- Base everything only on what is said in ${transcriptText ? 'the call' : 'the audio'}; do not make up names, dates or agreements.`));
  L.push(_P('- Si algo es ambiguo, indícalo como "(por confirmar)".', '- If something is ambiguous, mark it as "(to be confirmed)".'));
  L.push(_P('- Usa Markdown con encabezados y viñetas para que sea fácil de leer' + (purpose === 'minutes' ? ', salvo el cuerpo del correo, que va en texto plano.' : '.'), '- Use Markdown with headings and bullets so it is easy to read' + (purpose === 'minutes' ? ', except the email body, which goes in plain text.' : '.')));
  return L.join('\n');
}
