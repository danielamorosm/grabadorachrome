/* Generador de prompts para transcribir/analizar la grabación con cualquier IA (ChatGPT, Gemini, Claude…). */
const PROMPT_PURPOSES = [
  { id: 'summary', label: 'Resumen general', hint: 'Lo más importante en 2 minutos de lectura' },
  { id: 'todo', label: 'Lista de pendientes (to-do)', hint: 'Tareas con responsable, fecha y prioridad' },
  { id: 'minutes', label: 'Minuta para correo con acuerdos', hint: 'Lista para pegar y enviar' },
  { id: 'coaching', label: 'Recomendaciones para llevar mejor la llamada', hint: 'Feedback sobre cómo condujiste la conversación' },
  { id: 'transcript', label: 'Solo transcripción con hablantes', hint: 'Texto completo, quién dijo qué' },
];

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
    const who = ranked[1] && ranked[1][1] / sum > 0.3 ? `${ranked[0][0]} y ${ranked[1][0]}` : ranked[0][0];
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
    out.push({ name: c.name || '¿?', text, t: c.t || 0 });
  }
  return out;
}

function captionsToText(rec) {
  return cleanCaptions(rec.captions).map((c) => `[${fmtClock(c.t)}] ${c.name}: ${c.text}`).join('\n');
}

/** Instrucciones del "Paso 2" para cada propósito (lo que el usuario puede editar). */
function purposeInstructions(purpose, userName) {
  const me = (userName || '').trim();
  const meLabel = me || 'Yo';
  const L = [];
  switch (purpose) {
    case 'summary':
      L.push('Un resumen general con este formato:');
      L.push('1. **Resumen ejecutivo** (3–5 líneas): de qué se trató y a qué se llegó.');
      L.push('2. **Temas tratados**: viñetas con los puntos clave de cada tema, en el orden en que se hablaron, con su marca de tiempo.');
      L.push('3. **Decisiones tomadas**.');
      L.push('4. **Pendientes**: quién hace qué y para cuándo (si se dijo).');
      L.push('5. **Preguntas abiertas o riesgos** que quedaron sin resolver.');
      L.push('6. **Datos importantes** mencionados (cifras, fechas, nombres, herramientas, precios).');
      break;
    case 'todo':
      L.push('Una lista de pendientes accionable:');
      L.push('- Agrupa por responsable, empezando por **mis pendientes** (' + meLabel + ').');
      L.push('- Cada tarea en formato: `- [ ] Verbo + tarea concreta — Responsable — Fecha límite (o "sin fecha") — Prioridad Alta/Media/Baja — [mm:ss]`.');
      L.push('- Si una tarea se mencionó sin responsable claro, ponla en "Sin asignar" y sugiere a quién le corresponde.');
      L.push('- Al final, una sección **Seguimientos** con lo que debo confirmar o preguntar a otros.');
      L.push('- No incluyas tareas que no se hayan mencionado o deducido claramente de la conversación.');
      break;
    case 'minutes':
      L.push('Una minuta lista para enviar por correo a los participantes, en tono profesional y cordial, en texto plano (sin tablas, listas simples), con esta estructura:');
      L.push('- **Asunto:** propuesto, breve y claro.');
      L.push('- Saludo breve.');
      L.push('- **Objetivo de la reunión** (1–2 líneas).');
      L.push('- **Asistentes.**');
      L.push('- **Puntos tratados:** resumen breve por tema.');
      L.push('- **Acuerdos:** numerados; cada uno con responsable y fecha compromiso.');
      L.push('- **Próximos pasos** y, si se mencionó, **fecha de la próxima reunión**.');
      L.push('- Cierre pidiendo confirmar o corregir los acuerdos, y firma con mi nombre' + (me ? ` (${me})` : '') + '.');
      L.push('Marca con "(por confirmar)" cualquier acuerdo, fecha o responsable que no haya quedado explícito.');
      break;
    case 'coaching':
      L.push(`Analiza cómo conduje yo (${meLabel}) la llamada y dame recomendaciones concretas para mejorar:`);
      L.push('1. **Resultado de la llamada**: ¿se cumplió el objetivo? ¿quedaron próximos pasos claros?');
      L.push('2. **Evaluación del 1 al 10** en: claridad al comunicar, escucha activa, calidad de las preguntas, manejo del tiempo, manejo de objeciones o desacuerdos, cierre y compromisos. Una línea de justificación por cada una.');
      L.push('3. **Balance de participación**: comenta el tiempo de habla y si hablé de más o de menos.');
      L.push('4. **3 cosas que hice bien**, citando el momento [mm:ss].');
      L.push('5. **3 cosas a mejorar**: para cada una cita el momento [mm:ss], lo que dije y **una frase alternativa** que habría funcionado mejor.');
      L.push('6. **Señales del otro lado** que pude haber aprovechado (dudas, interés, objeciones no resueltas).');
      L.push('7. **Checklist breve** para mi próxima llamada de este tipo.');
      L.push('Sé directo y específico; evita consejos genéricos.');
      break;
    case 'transcript':
      L.push('Solo la transcripción completa y limpia del Paso 1 (sin muletillas repetitivas, pero sin cambiar el sentido), con hablante y marca de tiempo en cada intervención. No agregues resumen ni temas.');
      break;
  }
  return L.join('\n');
}

function buildAIPrompt(rec, opts = {}) {
  const purpose = opts.purpose || 'summary';
  const me = (opts.userName || '').trim();
  const meLabel = me || 'Yo';
  const participants = (opts.participants || []).map((s) => s.trim()).filter(Boolean);
  const context = (opts.context || '').trim();
  const duration = rec.sampleRate ? rec.samples / rec.sampleRate : 0;
  const date = new Date(rec.startedAt).toLocaleString('es', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  const talk = rec.talk || {};
  const talkTotal = (talk.me || 0) + (talk.others || 0);
  const voice = compactVoice(rec.voice);
  const includeTranscript = purpose === 'transcript' || !!opts.includeTranscript;
  // Si viene transcriptText, la IA recibe texto (no audio): p. ej. Claude, que no acepta audio.
  const transcriptText = (opts.transcriptText || '').trim();
  const raw = !!opts.transcriptRaw; // transcripción sin hablantes (OpenAI)

  const L = [];
  L.push(transcriptText
    ? 'Eres un asistente experto en analizar reuniones de trabajo. Abajo tienes la transcripción automática de una videollamada, generada por IA a partir del audio. Léela completa antes de responder.'
    : 'Eres un asistente experto en analizar reuniones de trabajo. Te adjunto el audio de una videollamada (archivo de audio). Escúchalo completo antes de responder.');
  L.push('');
  L.push('## Datos de la llamada');
  L.push(`- Título: ${rec.title || 'Llamada'}`);
  L.push(`- Fecha: ${date}`);
  L.push(`- Duración: ${fmtClock(duration)}`);
  L.push(`- Quién grabó: ${me ? me : 'yo'} (mi voz entra por el micrófono)`);
  if (participants.length) L.push(`- Participantes: ${participants.join(', ')} (lista detectada automáticamente; puede estar incompleta)`);
  if (talkTotal > 0) {
    const pMe = Math.round(((talk.me || 0) / talkTotal) * 100);
    L.push(`- Tiempo de habla aproximado: ${meLabel} ${pMe}% · resto de participantes ${100 - pMe}%`);
  }
  if (context) L.push(`- Contexto adicional: ${context}`);
  L.push('');

  const speakers = compactLabeled(rec.speakers);
  const captions = opts.includeCaptions === false ? [] : cleanCaptions(rec.captions);

  if (speakers.length) {
    L.push('## Quién habla, por nombre (detectado en Google Meet)');
    L.push('Tramos en los que Meet marcó a cada persona como hablando (indicador de audio de su recuadro). Puede haber pequeños desfases o huecos; úsalo para atribuir las intervenciones a la persona correcta:');
    const st = rec.speakerTalk || {};
    const tot = Object.values(st).reduce((a, b) => a + b, 0);
    if (tot > 0) {
      const share = Object.entries(st).sort((a, b) => b[1] - a[1]).map(([n, v]) => `${n} ${Math.round((v / tot) * 100)}%`).join(' · ');
      L.push(`Tiempo de habla por persona: ${share}`);
    }
    for (const v of speakers) L.push(`[${fmtClock(v.start)}–${fmtClock(v.end)}] ${v.who}`);
    if ((rec.speakers || []).length > speakers.length) L.push('(simplificado: agrupado por bloques de tiempo según quién habló más)');
    L.push('');
  }

  if (captions.length) {
    L.push('## Subtítulos automáticos de Google Meet (con nombre de quien habla)');
    L.push('Son un borrador generado en vivo por Meet: los nombres son fiables, pero el texto puede tener errores. Contrástalo con el audio.');
    for (const c of captions) L.push(`[${fmtClock(c.t)}] ${c.name}: ${c.text}`);
    L.push('');
  }

  if (voice.length && !speakers.length) {
    L.push('## Mapa de quién habla (medido por la grabadora)');
    L.push(`La grabación mezcla mi micrófono con el audio de la llamada. Estos tramos indican cuándo hablaba "${meLabel}" y cuándo hablaba alguien del otro lado ("Otros"; no distingue entre personas). Úsalos para atribuir correctamente las intervenciones:`);
    for (const v of voice) L.push(`[${fmtClock(v.start)}–${fmtClock(v.end)}] ${v.who === 'me' ? meLabel : v.who === 'both' ? `${meLabel} y Otros (conversación cruzada)` : 'Otros'}`);
    if ((rec.voice || []).length > voice.length) L.push('(mapa simplificado: agrupado por bloques de tiempo según quién habló más)');
    L.push('');
  }

  if (transcriptText) {
    L.push('## Transcripción automática');
    L.push(raw
      ? 'Esta transcripción NO distingue quién habla y las marcas [mm:ss] son aproximadas. Atribuye cada intervención usando los datos de Meet y el mapa de quién habla de arriba, y el contexto de la conversación.'
      : 'Ya incluye hablantes y marcas de tiempo; puede tener errores de reconocimiento.');
    L.push('<<<TRANSCRIPCION');
    L.push(transcriptText);
    L.push('TRANSCRIPCION>>>');
    L.push('');
    if (includeTranscript) {
      L.push('## Paso 1 — Transcripción con hablantes');
      L.push(`Entrega la transcripción limpia y completa, con "${meLabel}" para mi voz y el nombre de cada participante cuando se pueda saber (si no, "Participante 1", "Participante 2"… de forma consistente), y [mm:ss] en cada cambio de hablante.`);
      L.push('');
    }
  } else {
    L.push('## Paso 1 — Transcripción');
    if (captions.length) L.push('Usa los subtítulos de Meet como base (sobre todo para saber quién habla) y corrígelos con lo que realmente se oye en el audio.');
    L.push(`Transcribe la conversación identificando a cada hablante. Usa "${meLabel}" para mi voz y, para los demás, su nombre ${speakers.length || captions.length ? 'según los datos de Meet de arriba' : 'si se menciona o se deduce por contexto'}${participants.length ? ' (apóyate en la lista de participantes)' : ''}; si no se puede saber, "Participante 1", "Participante 2", etc., de forma consistente. Agrega la marca de tiempo [mm:ss] en cada cambio de hablante. Marca como [inaudible] lo que no se entienda; no lo inventes.`);
    L.push(includeTranscript
      ? 'Incluye la transcripción completa en tu respuesta.'
      : 'No muestres la transcripción completa: úsala solo como base para el Paso 2.');
    L.push('');
  }

  L.push('## Paso 2 — Lo que necesito');
  const instr = (opts.instructions || '').trim();
  L.push(instr || purposeInstructions(purpose, me));
  const extra = (opts.extra || '').trim();
  if (extra) {
    L.push('');
    L.push('## Indicaciones adicionales del usuario (tienen prioridad)');
    L.push(extra);
  }
  L.push('');
  L.push('## Reglas');
  L.push('- Responde en español.');
  L.push(`- Basa todo únicamente en lo que se dice en ${transcriptText ? 'la llamada' : 'el audio'}; no inventes nombres, fechas ni acuerdos.`);
  L.push('- Si algo es ambiguo, indícalo como "(por confirmar)".');
  L.push('- Usa Markdown con encabezados y viñetas para que sea fácil de leer' + (purpose === 'minutes' ? ', salvo el cuerpo del correo, que va en texto plano.' : '.'));
  return L.join('\n');
}
