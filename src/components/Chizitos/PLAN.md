# Plan: `/lab/chizitos-builder`

Juego WebGL: el usuario arma un muñeco con chizitos y palitos (como en los cumpleaños infantiles) y después ese muñeco pelea contra otro. Todo en 3D, con luz realista, texturas procedurales y animación procedural que sale de la forma de cada muñeco.

**Estado (2026-12-13):** el MVP (fases 0 a 6: setup, look-dev, anatomía, constructor, animación procedural, pelea y pulido) está aprobado. Fase 7 hecha: interfaz nueva (barra a la izquierda, modos Diseño / Modo libre / Pelear), modo libre con golpes manejados por el jugador y uso en celulares. **La textura del chizito se rehízo con fotos de referencia (2026-12-14); falta que el usuario la apruebe.** El usuario va a seguir pasando mejoras de UX; quedan detalles de pulido sueltos (ver las fases 6 y 7).

---

## Decisiones tomadas

| Tema | Decisión |
|---|---|
| Ruta | `/lab/chizitos-builder` |
| Catálogo | **3 chizitos** (gordo, fino, corto) y **5 palitos** (normal —id `curvo`—, largo, corto, grueso, quebrado). El primero de cada lista es el de por defecto (el normal, entre los palitos). Cada tipo se puede repetir, con un límite total de piezas. (2026-12-13: se sacó el palito largo por demasiado largo y el chizito normal pasó a llamarse fino; los diseños guardados se migran al cargar. 2026-12-14: el palito corto pasó a llamarse largo, se agregó un corto de la mitad de ese largo (1/3 y 1/3 × 1.15 resultaron demasiado cortos) y el curvo, ahora por defecto, se muestra como «Normal»; los diseños guardados con la clave v1 se migran corto → largo.) |
| Geometría | Procedural, salvo los tipos que tienen modelo de Blender. **2026-12-14: el gordo salió un rato de `public/models/chizito/chizito.glb` y volvió a ser procedural** (al usuario no le gustó el glb; lo va a modificar). Queda armado en [geometry/chizitoModel.ts](geometry/chizitoModel.ts), con `MODEL_URLS` vacío: se carga una vez detrás del loader (si falla, queda procedural), se le sacan UVs y costuras, se centra con el eje largo en Y, se subdivide a ~1.1 mm por arista (punto medio de Hermite con las normales; con 2 mm las mordidas quedaban facetadas) y cada pieza se escala a las medidas del catálogo (así uniones, física e imanes no cambian), con giro, curva, tono y las burbujas grandes de la procedural según la seed. Para sumar otro tipo: agregarlo a `MODEL_URLS`. |
| Pelea | **Pelean solos (IA contra IA)**. Se mantiene una interfaz de controlador común para sumar control del jugador después. |
| Física | **Sin Rapier.** Física propia y liviana para el KO y los escombros (mejor control del gamefeel y sin ~1.5 MB de WASM). |
| Escala | 1 unidad = 10 cm (la misma del rig de estudio, así sombras y bias se reusan). |
| `chizito.glb` (raíz) | Solo referencia de proporciones: tiene 3 copias superpuestas del muñeco, un esqueleto humano de Rigify y materiales procedurales de Blender que no se exportan. |

### Cómo tienen que verse (feedback del usuario)

- **Chizito:** espuma de maíz inflada, **amarillo pálido / crema** (no naranja). Cápsula lisa de **ancho casi constante**, a lo sumo un estrangulamiento muy leve. Poros visibles y un **brillo aceitoso con destellos chiquitos**.
  - Se descartó: grumos y burbujas con paredes (parecía pollo frito), domos parejos (cáscara de limón), polvo tipo Cheeto naranja, formas irregulares.
- **Palito:** sin sal. El de todos los días es el **largo: 0.65 × un chizito fino** (2.9 cm), con una punta quebrada (es la medida de las patas del cuerpo recién puesto). El **corto** es la mitad de eso (~1.45 cm). Los otros son algo más largos (grueso 0.75×, normal/curvo 0.85×, quebrado 0.9×) y **ninguno llega a 1.25×** (el largo que había antes, que resultó demasiado largo).
- **Chizito por defecto:** el gordo (el cuerpo de casi todos los muñecos).

---

## Lo que ya existe

```
src/pages/lab/chizitos-builder/index.tsx   página full-screen (Canvas, loader, barra de la izquierda, modos, HUDs)
src/components/Chizitos/
  model/catalog.ts            tipos y medidas del catálogo (fuente de verdad); tipos renombrados o sacados
  model/design.ts             DollDesign (piezas con transform), designBuilder, reseed
  model/shapes.ts             cápsula del chizito y eje del palito (con bisagra) en espacio del muñeco
  model/anatomy.ts            analyze(): grafo, torso, cabeza, miembros, masa, apoyo, ataques, stats
  model/presets.ts            5 muñecos de muestra (alturas calculadas desde el largo de las patas); el primero es la referencia de los stats
  model/rng.ts                RNG con seed, Perlin 3D, fBm
  geometry/chizitoGeometry.ts icosfera → cápsula (área pareja), estrangulamientos, ovalado
  geometry/palitoGeometry.ts  tubo sobre arco, puntas redondeadas o partidas (miga), bisagra
  geometry/plateGeometry.ts   plato de cartón plisado (el ring)
  textures/*.ts               espuma, corteza, papel (DataTextures generadas en CPU)
  materials/shaderPatch.ts    varios parches onBeforeCompile por material
  materials/foamMaterial.ts   triplanar, cavidad, SSS falso, destellos de aceite
  materials/leafLight.ts      sol filtrado por hojas (rama cercana nítida + copa difusa, con viento); textura en textures/leafTextures.ts
  textures/woodTextures.ts    mesa de madera: color, normal y roughness procedurales (juntas, veta, poros, rayones)
  assets.ts                   genera y cachea texturas y materiales compartidos
  scene/                      Studio (luces), Backdrop (foto del patio desenfocada, con paralaje; niebla de un color sacado de la foto; descartado: que la mesa leyera la foto en pantalla, se veía como un reflejo y se desfasaba), PartyTable (tapa de 3,2 × 1,98 m, tablas a lo largo), Effects (N8AO, tone mapping, SMAA), calidad automática (quality.ts, QualityMonitor)
  pieces/                     <Chizito>, <Palito>, <Doll design>
  anatomy/                    capa de debug (AnatomyOverlay), escena y panel de la vista Anatomía
  builder/placement.ts        dónde va cada pieza, espejo, imanes, puntas libres, validación (sin React)
  builder/history.ts          deshacer/rehacer, renombrar (fuera del historial), nombres al azar, guardado en localStorage
  builder/BuilderScene.tsx    mouse (o dedo) sobre el muñeco, fantasmas, borrar
  builder/BuilderToolbar.tsx  Diseño: panel (nombre, pestañas Partes/Plantillas), riel de íconos (piezas) y BuilderActions (nuevo muñeco «+», seleccionar, sacar, girar, simetría, deshacer, rehacer: barra flotante arriba, centrada en el espacio que deja la barra lateral; en celulares, botones de 36 px al lado del riel y, si no entra, se desliza de costado)
  builder/selection.ts        herramienta Seleccionar: qué pieza se puede girar (rotateRule), girar y sacar con espejo
  builder/templatePhotos.ts   fotos de las plantillas (builder/templates/*.webp), en el orden de PRESETS
  rig/buildRig.ts             segmentos rígidos (cuerpo, miembros, huesos) con pivotes hundidos en el chizito; datos de las patas
  rig/motor.ts                DollMotor: marcha, saltos, arrastre y resortes por frame (sin React)
  rig/fall.ts                 cómo cae un muñeco inestable; tiempos y rebote de la prueba
  rig/DropTest.tsx            la prueba: cae al plato y, si es inestable, vuelca
  rig/MotionSandbox.tsx       Modo libre: la prueba al entrar y después el Fighter manejado por el jugador
  ui/                         barra de la izquierda (Sidebar, ModeSelector), botones, íconos, joystick táctil, media queries
  fight/colliders.ts          cadenas de cápsulas de las piezas, puntos más cercanos entre segmentos
  fight/physics.ts            cuerpos rígidos caseros (escombros, KO, fuera del plato) y migas
  fight/moves.ts              golpes desde los ataques: segmento, fases, duraciones, alcance, direcciones
  fight/fighter.ts            Fighter: diseño que se rompe, rig/motor, golpe en curso, vida por pieza
  fight/ai.ts                 IA por utilidad (FighterController)
  fight/player.ts             PlayerController: teclado (E pega), joystick, golpe elegido y toque; nombres de los golpes
  fight/rival.ts              rival con seed sobre plantillas, con presupuesto parecido
  fight/sim.ts                FightSim: golpes barridos, daño, reacciones, fin, cámara, piezas a dibujar
  fight/FightScene.tsx        escena: piezas por matriz, migas instanciadas, cámara que encuadra y tiembla
  fight/FightHud.tsx          vida, presentación, avisos de golpes y resultado (HTML, transiciones con GSAP)
  fight/introCamera.ts        cámara de la presentación (primeros planos y apertura al VS)
  fight/sound.ts              sonido procedural (WebAudio)
  lookdev/                    escena de prueba: catálogo + muñeco de referencia; LookDevStage elige la vista
```

- El diseño admite piezas dañadas: `PalitoPart.span` (el pedazo que queda de un palito partido, en fracciones del largo; posición y orientación siguen siendo las del entero) y `ChizitoPart.bites` (mordidas en espacio local). `palitoAxis`, `analyze` y la geometría las respetan; el constructor nunca las usa.

Los modos se eligen arriba de la barra de la izquierda (ver la fase 7):
- **Diseño** (el principal): el constructor. Nombre editable, pestañas Partes (por defecto) y Plantillas (fotos), herramientas en una barra arriba al centro de la escena (Seleccionar con V: click en una pieza, Supr la saca, R la gira si se puede, Esc la suelta), estadísticas a pedido.
  - Qué se gira con Seleccionar: el cuerpo solo (parado/acostado); un chizito ensartado en un único palito (alineado/cruzado/cruzado al revés); un palito normal (curvo) o quebrado con una punta libre (90° sobre su eje). No: el cuerpo con piezas, un chizito con 2+ palitos, un palito que une dos chizitos, un palito recto. El giro se valida como al poner piezas y no puede cambiar las uniones.
- **Modo libre**: al entrar, la prueba (cae al plato). Enfrente está **Sparring** como saco de boxeo: es FightSim en modo sparring (setup.sparring), así los golpes muerden, sacan migas, parten palitos y muestran el daño igual que en la pelea; el saco no se mueve ni pega, tu muñeco no se lastima, no hay tiempo ni fin, la cámara es libre y, cuando el saco se desarma, vuelve a aparecer a los 2.5 s. Los golpes apuntan al saco si está adelante (±70°) y cerca (1.3 u); si no, al frente. La ayuda de los controles es un «?» arriba a la derecha (al lado del sonido); el golpe elegido se ve solo en la barra lateral (no hay cartel abajo). Si es estable, se maneja con WASD/flechas (o joystick), 1 a n eligen el golpe y la E lo tira (en pantallas táctiles, un toque o «¡Pegar!»). En desarrollo, "Paseo solo" y "Pies" (apoyos en verde, pies en el aire en naranja y su lugar ideal).
- **Pelear**: tu muñeco (solo si es estable) contra un rival generado. Durante la pelea no hay menú (ni barra lateral ni riel: no se puede cambiar el nombre ni nada a mitad); arriba a la izquierda, «Terminar pelea» (o Esc) vuelve al modo desde el que se entró, y en celulares el sonido va al lado. Vida de los dos (mismo color, de verde a rojo según baja, con el tramo perdido que se vacía con retraso), el daño de cada golpe como un número animado en el lugar del golpe (fight/DamagePopups.tsx, HTML pegado al punto 3D) (sin el nombre del golpe; solo avisa «¡Se partió!» / «¡Se desmigajó!»), resultado con "Revancha" y "Otro rival". `?rival=123` en la URL repite un rival. En desarrollo, `window.__fight` es la simulación (y `sim.followCamera = false` suelta la cámara).
- **Piezas** (solo en desarrollo): el catálogo y el muñeco de referencia. Botones "Otra tanda" (nuevas seeds) y "Nombres".
- **Anatomía** (solo en desarrollo): tu muñeco (por defecto) o uno de los 5 presets, con el esqueleto deducido (miembros por color, codo/rodilla, huesos, torso, cabeza, centro de masa, apoyos) y el panel con locomoción, equilibrio, stats y ataques.
- Se agregó `postprocessing` como dependencia directa (misma versión que ya estaba) para `ToneMappingMode.NEUTRAL`.
- Card en el lab: "en construcción".

### Problemas conocidos y pendientes

- **Textura del chizito (2026-12-14, a la espera de que el usuario la vea):** rehecha a partir de 6 fotos macro que mandó (chizitos de 1 a 1.5 cm de ancho). Primer intento: costra granulada fina con poros como pozos. El usuario dijo que "parece algo muy sólido": es una fritura de maíz **súper aireada y crujiente, como un Cheeto pero más inflado, tipo Cheese Ballz**. Ahora la superficie son **burbujas pegadas** (domos de 0.4 a 2 mm, tres capas, el domo más alto entre los vecinos: con el punto Worley más cercano quedaban escalones), con grietas entre ellas y los poros solo en las grietas; granulado fino suave. La geometría suma burbujas grandes (`billowAt`: |ruido| suavizado a ~7.5 y ~3.8 mm, 0.7 mm). Tercera vuelta (el usuario: "le falta brillo y sigue pareciendo muy compacta", con una foto de Cheese Ballz y un set albedo/normal/height/roughness de referencia): bultos más blandos, granulado cristalino facetado (conitos de ~0.3 mm), grietas casi sin oscurecer (cavidad 0.25), wrap 1 y translucidez 1.4; **manchas de aceite** en el canal A de la textura de datos que bajan la rugosidad y concentran el clearcoat (×0.3 afuera, ×1.5 adentro; con ×2 parecía cáscara de limón mojada); destellos densos (420 celditas por unidad, 85 %, lóbulo 90, micro-normales ±30°). Cuarta vuelta: con el parche a 14 mm y los bultos marcados "parece espuma de poliuretano en vez de una fritura fina", y el color pálido (#fdf6cc…) quedó "muy pálido". Ahora: parche de 9 mm, bultos muy suaves (textura y geometría ±0.2 mm), manda el granulado cristalino (dos capas de conitos, ~0.3 y ~0.15 mm), relieve ×1.3, destellos a 460 por unidad, colores a mitad de camino (#fdf5c2, #f8e68f, #f2d571). Descartado en el camino: costra con surcos en red (barro cuarteado), poros muy deformados (gusanos), poros con borde levantado (burbujitas), demasiado relieve fino (toalla o esponja de mar). El brillo de la textura se centra en 0.5 para no cambiar el color promedio. En el shader, la cavidad satura en vez de agrisar y la luz ambiente sale entibiada y ×1.3 (`ambientTint`, dispersión): antes la sombra tiraba a mostaza u oliva. La geometría suma bultitos de ~4 mm y arrugas que cruzan la pieza. La textura de espuma pasó a 512 px (384 en táctiles): 10 mm en 1024 px era más de lo que llega a la pantalla. De las fotos, las naranjas (tipo Cheeto) solo se tomaron como referencia de superficie, no de color.
- **Desenfoque:** se sacó (2026-12-13, lo pidió el usuario). El `DepthOfField` de `postprocessing` dejaba un halo rosado y además corría siempre, aunque estuviera apagado.
- En sombra el amarillo del chizito puede tirar a lima por la luz de relleno fría.

---

## Próximas fases

### Fase 2: anatomía (TS puro, sin React) — HECHA

`analyze(design) → Anatomy`, re-ejecutable en plena pelea cuando algo se rompe. Las uniones se deducen de la geometría (una punta o un tramo de palito dentro de la cápsula de un chizito). Probado con los 5 presets:

| Preset | Resultado |
|---|---|
| Persona (antes "De la foto") | camina, equilibrio dinámico; 2 piernas, 2 brazos, cuello → cabeza |
| Cuadrúpedo | camina, estable; 4 piernas, cola, cuello → cabeza |
| Trípode con maza | camina, estable; 3 piernas, brazo con maza, brazo con codo |
| Gusano | rueda, estable; 2 antenas, columna de 3 chizitos |
| Sparring (antes Pogo) | salta, equilibrio dinámico; 1 pierna, 2 brazos, cabeza; es el saco de boxeo del modo libre |

Detalles de la implementación (lo que sigue describe el diseño original):

- **Datos:** `DollDesign = { version, name, parts }`. Chizitos = nodos, palitos = aristas. Palito clavado por las dos puntas = hueso (cuello); con una punta libre = apéndice.
- **Clasificación:** torso (chizito más grande cerca del centro de masa), cabeza (chizito unido arriba), piernas (apuntan abajo y tocan el piso), brazos (laterales), antenas (arriba), cola (atrás). Palito con un chizito en la punta = **maza**.
- **Física:** masa (el chizito es ~10× más liviano por volumen que el palito), centro de masa, polígono de apoyo, momento de inercia por miembro.
- **Stats con presupuesto:** vida (volumen de chizitos), estabilidad (apoyo / altura del centro de masa), velocidad (largo de pierna × frecuencia de paso / peso), alcance, golpe (masa de la punta × largo).
- **Locomoción derivada:** 2+ piernas camina; 1 salta; 0 rueda o se arrastra; centro de masa fuera del apoyo = "se cae" (inestable).
- **Debug:** overlay con miembros por color, centro de masa y polígono de apoyo.

### Fase 3: constructor — HECHA

Cómo quedó:
- Primer chizito: click en cualquier lado pone el cuerpo en el centro (R: parado, acostado de costado, acostado hacia adelante).
- Palito: se clava donde está el mouse sobre un chizito. R cambia el modo: **sale derecho** (normal de la cápsula, enganchada a los ejes a < 12°), **pata** (sale por abajo del chizito; la separación sale de cuánto se corre el mouse a los costados *en pantalla*, porque desde arriba solo se ve el costado del chizito: sobre el centro sale una pata al medio, hacia el borde se separan hasta 0.55 r; cuanto más juntas, más derechas, de 2° a 9°) u **horizontal**. Sobre una tapa, a < 55° del eje, sale del polo: un click arriba del cuerpo da un cuello derecho.
- Chizito: se ensarta en la punta libre de un palito (R: alineado, cruzado, cruzado al revés).
- Simetría en X (por defecto): espejo con giro extra en Y para que la curva de los palitos quede del mismo lado; imán al centro (< 2.5 mm del plano); las piezas centradas no se duplican.
- Validación: máximo 6 chizitos y 10 palitos; chizitos que se pisan; palitos que se cruzan afuera de los chizitos (adentro está permitido). El fantasma se pone rojo y el mensaje dice por qué.
- Sacar: saca la pieza, su espejo y lo que quede suelto. Deshacer/rehacer (Ctrl+Z, Ctrl+Shift+Z), teclas 1–9 para las piezas, Supr para sacar.
- Guardado automático en localStorage; "Muestras…" carga los presets.
- Probar: cae al plato con rebote; si está en equilibrio dinámico se bambolea; si se cae, vuelca alrededor del borde de apoyo hasta que alguna pieza toca el plato.

Quedó para el pulido: la bandeja de copetín dentro de la escena (hoy los íconos son SVG en HTML), miniaturas 3D, radar de stats (hoy barras), ajustar el ángulo de la bisagra del quebrado al armar.

Diseño original:
- Bandeja de copetín en la escena con los compartimientos del catálogo + tira HTML con miniaturas 3D y stats al pasar el mouse.
- Clavar palito: raycast al chizito → punto y normal, preview fantasma, entra ~30%, se orienta dentro de un cono.
- Ensartar chizito en la punta libre de un palito. Simetría en X por defecto. Deshacer / rehacer.
- Validación en vivo (superposición, límite de piezas, ¿se para?), radar de stats, botón "Probar", guardado en localStorage.
- El muñeco de referencia de [lookdev/LookDevScene.tsx](lookdev/LookDevScene.tsx) pasa a ser un preset.

### Fase 4: animación procedural (sandbox) — HECHA

Cómo quedó:
- **Rig:** recorrido desde el torso; cada palito decide si es parte del segmento actual, un miembro (gira sobre su salida del chizito) o un hueso (segmento hijo con lo que cuelga). Pose aplicada por refs, sin re-render.
- **Camina:** pies apoyados fijos; altura, cabeceo y rolido del cuerpo por mínimos cuadrados (cada cadera a su largo de pata del pie) con regularización de la inclinación y suavizado. Paso en arco cuando el pie se aleja 0.26 L de su lugar ideal (0.04 L quieto, para acomodarse), duración 0.24·√(L/0.42) s, nunca con un vecino en el aire ni más de la mitad de las patas a la vez: 2 patas alternan, 4 trotan en diagonal, 3 de a una. El pie cae adelante del lugar ideal (velocidad × duración).
- **El cuerpo no va más rápido que sus patas:** si un pie apoyado se atrasa más de 0.3 L, frena y gira más despacio (sin esto el cuadrúpedo se desplomaba); los pasos de pies muy atrasados son más rápidos; el cuerpo nunca baja más de 0.2 L.
- **Rodilla (quebrado):** se dobla al levantar el pie. Sin IK de dos huesos todavía.
- **Salta:** saltitos parabólicos que cubren también el tiempo apoyado; quieto, péndulo invertido sobre el pie (el cuerpo se acomoda para que el pie no se mueva) y un saltito de equilibrio cada ~2.6 s.
- **Se arrastra:** impulsos a 1.5 Hz con serpenteo; los resortes de la columna propagan la onda.
- **Resortes:** brazos, antenas, colas, cuello y columna reaccionan a la aceleración del cuerpo (filtrada), frecuencia 2.4·√(0.42/L) Hz (×0.65 con chizito en la punta), más un vaivén leve en reposo.
- Velocidad máxima desde el stat de velocidad (0.3 u/s el de referencia); giro 1.6 rad/s.
- Muñeco que no se para: queda tirado en la pose de la caída y no se mueve.

Diseño original:
- Rig: jerarquía de Object3D desde el grafo; cada palito pivota en su inserción.
- **Marcha tipo compás** (los palitos no tienen rodilla): pies apoyados fijos; altura, cabeceo y rolido del cuerpo se resuelven para que |cadera − pie| = L. Paso en arco cuando el pie ideal se aleja más de un umbral ∝ L; duración ∝ √L. Fases alternadas por ángulo.
- **Quebrado:** la bisagra es una rodilla o un codo → cinemática inversa de 2 huesos en ese miembro.
- Movimiento secundario con resortes (frecuencia ∝ 1/√largo, más lenta con chizito en la punta). Idle: balanceo (sin respiración: el cuerpo no sube y baja).
- Probar con 5 formas distintas manejando el muñeco con teclado (solo para el sandbox).

### Fase 5: pelea (autobattler) — HECHA

Cómo quedó:
- **Golpes** (`fight/moves.ts`): cada ataque de `analyze()` es un segmento del rig que gira sobre su pivote, con carga → golpe → seguimiento → vuelta; las duraciones salen de `attack.windup` (∝ √inercia). Piña: gancho desde el costado. Mazazo: de arriba hacia abajo. Cabezazo: el cuello se echa atrás y el cuerpo se tira adelante. Patada (3+ patas): la pata queda retenida fuera de la marcha. Coletazo: saltito y vuelta entera. Embestida (sin otro ataque): salto hacia adelante con todo el cuerpo. Durante la carga el golpe apunta al lado más cercano del chizito del rival; contra un blanco bajo (un gusano) el cuerpo se agacha más.
- **Al conectar**, el miembro se frena donde pegó y vuelve (no atraviesa); pausa de impacto de 50–100 ms y temblor de cámara (`setViewOffset`, no pelea con OrbitControls).
- **Hitboxes**: cadenas de cápsulas de las piezas reales (el chizito una cápsula, el palito 5 tramos sobre su eje), barridas entre el frame anterior y este en subpasos.
- **Daño por pieza**: impulso = masa del miembro × velocidad de cierre en el punto de contacto. Un chizito pierde espuma (0.6 cm³ por g·u/s, a lo sumo el 28 % del chizito por golpe: hacen falta 4), le queda una mordida (cráter de borde desmigajado, más claro adentro) y tira migas; sin espuma se desmigaja. Un palito junta esfuerzo (impulso × distancia a donde está clavado) y se parte al pasar 1.4e5·r³, entre la salida del chizito y el golpe (el quebrado, por la bisagra). Lo que queda suelto se cae como cuerpo rígido y se re-corre `analyze()`: renguea (2 patas → salta en una), pierde el ataque o queda una maza tirada. La pieza que pega también sufre un poco (30 %).
- **Reacción**: empujón y ladeo (resorte) según masa y estabilidad; los pies apoyados se quedan y la marcha los alcanza (trastabilla). Un golpe fuerte corta la carga del otro.
- **Fin**: KO si se desmigaja el chizito del cuerpo, no se para o le queda < 15 % de vida (se desarma pieza por pieza, cámara lenta ×0.25); fuera del plato si un golpe lo lleva más allá de r = 1.42 (sale entero, dando vueltas, y cae en la mesa); por puntos a los 90 s. El ganador festeja con saltitos.
- **Física casera** (`fight/physics.ts`): impulsos secuenciales con rozamiento, plato como función de altura (fondo, pared, labio, mesa), choques entre cadenas de cápsulas, las piezas que arrancan encimadas no chocan hasta separarse, cuerpos dormidos. Gravedad bajada a 40 u/s². Migas: partículas con rebote en dos `InstancedMesh` (espuma y miga de palito) con los mismos materiales; el parche de espuma y el de las hojas ahora tienen en cuenta `instanceMatrix`.
- **Separación**: las huellas (cápsula del torso sobre el piso) no se encastran, y las piezas que se meten en el otro se empujan de a poco. Caminar contra el otro no lo saca del plato: solo los golpes.
- **IA por utilidad** (`fight/ai.ts`): atacar (golpe listo, a tiro de la pieza más cercana del rival y de frente; los fuertes puntúan más), acercarse, retroceder (poca vida, recién golpeado o demasiado encima; no contra el borde) y rodear. Carácter por seed (agresividad, reflejos). Si se traba acercándose 1.5 s, pega con lo que más llega. `FighterController` es la interfaz para sumar al jugador.
- **Rival** (`fight/rival.ts`): plantillas bípedo, cuadrúpedo, trípode, pogo y gusano con tipos y ángulos al azar; se descartan los que no se paran, tienen piezas encimadas o no pegan (80 % sirve), y se elige el de presupuesto de stats más parecido al del jugador. ~10 ms.
- **Medido** en 40 peleas con lados alternados: 20/20 por lado, muestras 22 vs rivales 18; 32 KO, 4 fuera del plato, 4 por puntos; mediana 30 s (9–91 s). Una pelea entera simulada sin dibujar tarda ~0.2–0.5 ms por frame.

Quedó para el pulido: los escombros no chocan con los muñecos en pie; en los golpes la bisagra del quebrado usa el ángulo del diseño (no el animado); la huella del cuerpo es solo el torso (dos cuadrúpedos de costado pueden encimar las patas); la mordida se lee algo oscura por el AO.

Diseño original:
- Ataques derivados de miembros: anticipación → golpe → seguimiento → recuperación, duración ∝ momento de inercia (piña, mazazo, cabezazo, coletazo, patada, embestida).
- Hitboxes = cápsulas reales de las piezas, barridas entre frames.
- Daño por pieza: el palito **se parte** (la mitad cae, se re-corre `analyze()`: renguea o pierde el ataque); el chizito **se desmigaja**.
- Reacción: impulso según estabilidad. Fin por KO o fuera del plato; KO con física casera (las piezas se desarman sobre la mesa) y cámara lenta.
- IA por utilidad (distancia del mejor ataque, cooldown, retirada con poca vida, azar). Rival generado con seed sobre plantillas, con presupuesto similar.
- Cámara que encuadra a los dos, temblor en golpes; migas con InstancedMesh; HUD de vida.

### Fase 6: pulido — HECHA (2026-12-13)

Cómo quedó:
- **Medidor de fps** (`scene/FpsProbe.tsx`): arriba a la izquierda, fps, nivel de calidad automático y qué GPU usa el navegador (marca "integrada"). Escribe en el DOM dos veces por segundo, sin re-render. Siempre en desarrollo; publicado, con `?fps`. El panel de r3f-perf quedó solo con `?perf`.
- **Presentación** (GSAP, skill `threejs-gsap-animation`): la simulación marca los pasos (`INTRO_TIMES` en `fight/sim.ts`: el primero, el segundo, el VS, el arranque) y avisa con eventos `intro`. La cámara (`fight/introCamera.ts`) hace un primer plano de tres cuartos y bajo de cada uno (el presentado pega un saltito, `Fighter.presentHop`), y al VS se abre hasta encuadrar a los dos y termina en el ángulo del usuario; los easings de GSAP se aplican al leer el tiempo de la simulación. Los carteles (nombre, cómo anda, golpes), el sello VS, los avisos y el resultado entran y salen con GSAP en `FightHud`; las barras de vida aparecen recién con "¡A pelear!". La revancha usa una presentación corta (solo el VS). OrbitControls queda bloqueado durante la presentación.
- **Sonido procedural** (`fight/sound.ts`, WebAudio, sin archivos): granos de ruido filtrado y osciladores. Crujido de espuma (más granos cuanto más fuerte), palito partido (chasquido + "toc" + astillas), palito golpeado, chizito desmigajado, zumbido al tirar un golpe, toquecitos de los pedazos que caen (eventos `impact` de la física), golpe grave en el VS y en el KO. Paneado según la cámara; la cámara lenta lo hace más grave. Pasa por un compresor. Botón "Sonido" en la pelea (se recuerda); el audio arranca con los clicks (Pelear, Revancha, Otro rival). Medido con un analizador: picos entre 0.04 (toquecitos) y 0.25 (palito partido).
- **Descartado por el usuario:** compartir el muñeco por link y el video en la card del lab (en el lab no se usan videos por ahora).

Pendiente de pulido (de las fases 3 y 5): la bandeja de copetín dentro de la escena y miniaturas 3D en el constructor, radar de stats, ajustar la bisagra del quebrado al armar; que los escombros choquen con los muñecos en pie; la bisagra animada en los golpes; la huella del cuerpo es solo el torso; la mordida algo oscura por el AO.

### Fase 7: interfaz, modo libre y celulares — HECHA (2026-12-13)

Pedido del usuario después de aprobar el MVP. Cómo quedó:
- **Barra de la izquierda** (`ui/Sidebar.tsx`): abierta, el selector de modo y todo lo del modo; cerrada, un riel de íconos con lo más usado (piezas en Diseño; las herramientas van arriba al centro, golpes en Modo libre, otro rival en Pelear). En pantallas de menos de 768 px arranca cerrada y abierta va encima de la escena (se cierra al elegir algo). Nunca más alta que la escena: lo que no entra se scrollea adentro.
- **Modos** en vez de la barra de pestañas: **Diseño** (antes Armar), **Modo libre** (antes Mover) y **Pelear**. Anatomía y Piezas solo en desarrollo (`import.meta.env.DEV`), en un recuadro punteado. Pelear está deshabilitado si tu muñeco es inestable (el motivo va en el tooltip y en una línea abajo del selector).
- **Diseño:** el nombre es el título de la barra lateral, con un lápiz: click para cambiarlo en un diálogo (`ui/NameDialog.tsx`; renombrar no entra al historial). Al crear un muñeco con el «+» se abre el mismo diálogo con un nombre al azar de `NAMES` (`builder/history.ts`) ya seleccionado, y un dado para otro; «Después» se queda con el del azar. Pestañas **Partes** (por defecto: chizitos, palitos, herramientas) y **Plantillas** (fotos de los 5 presets; «Nuevo muñeco» es el «+» de la barra de arriba, al lado de Seleccionar; reemplaza el muñeco, se deshace con deshacer y conserva el nombre). Sacar, girar, simetría, deshacer y rehacer son íconos. Se sacaron el selector "Muestras…" y el botón "Probar".
- **Estadísticas a pedido** (botón en Diseño y Modo libre; en Anatomía siempre). Se sacó el peso (la barra y los gramos); `Stats` ya no tiene `peso`.
- **Modo libre:** al entrar, **la prueba** (la que antes era "Probar"): el muñeco cae al plato desde un poco más arriba y rebota (con un "toc"); si es inestable, vuelca (`rig/DropTest.tsx`) y aparece el aviso con "Ir a Diseño". Si es estable, es el mismo `Fighter` de la pelea sin rival, manejado por `PlayerController` (`fight/player.ts`): WASD/flechas para caminar, **1 a n** eligen el golpe y el **click** (sin arrastrar) lo tira; un click durante el golpe anterior se guarda 0.5 s. Sin rival, los golpes apuntan derecho al frente desde donde salen. Los golpes van ordenados por fuerza (como en `analyze`); si hay dos del mismo tipo, dice el lado ("Piña (izq.)": la izquierda del muñeco es +X). Zumbido al pegar.
- **Celulares:** riel de íconos, joystick abajo a la izquierda (relativo a la cámara: el muñeco gira hacia donde apunta el pulgar en pantalla y camina; de espaldas, gira casi en el lugar; no es de tanque como WASD) y botón "¡Pegar!" abajo a la derecha en el modo libre (o tocar la escena); en el constructor, el fantasma se calcula también al apoyar el dedo (un toque no pasa por encima antes del click) y no se borra con el `pointerout` que llega antes del click; textos "Tocá…" en vez de "Hacé click…". En pantallas verticales el FOV vertical crece para que entre de ancho lo mismo que en una pantalla cuadrada (con 28° fijos el muñeco llenaba la pantalla). HUD de la pelea y estadísticas acomodados (las estadísticas van abajo, al lado del riel). El sonido es un ícono arriba a la derecha en desktop; en celulares, en el menú y el riel.
- **Alto de la página:** vive dentro de `LabLayout` (`py-10`): el contenedor del Canvas es `fixed` de `top-10` al borde de abajo. Antes medía `100svh` desde 2.5 rem más abajo y se cortaba.
- **Cámara:** puede bajar hasta ver el muñeco apenas desde abajo: el ángulo máximo sale, en cada cuadro, de la distancia al blanco y de la altura del plato o la mesa debajo de la cámara (`CameraFloor` en `LookDevStage`), con un margen de 5 mm y como mucho 20° mirando hacia arriba.
- **Patas en la tapa de abajo:** en "sale derecho", la tapa de abajo solo engancha al polo a menos de 12° (la de arriba sigue en 55°, para los cuellos): con la cámara baja se apunta donde se quiere.
- **Patas apenas cortas:** una pata que apunta para abajo apoya aunque le falten hasta 6 mm (`LEG_GROUND_TOLERANCE`); el motor pone todos los pies en el piso (`footHeight = 0`) y el cuerpo se inclina. Antes, las patas abiertas desde la tapa de abajo (cuanto más abiertas, más arriba queda la punta) contaban como brazos: el trípode del usuario salía "1 pierna, 4 brazos", saltando en una pata y sin patada.
- **Cabezazo:** no baja más de ~17° (apuntando al rival) ni sigue mucho hacia abajo, y el cuerpo se inclina menos (como mucho 0.3 rad más 0.18): con el cuerpo inclinado la cabeza se metía en el torso.
- "De la foto" pasó a llamarse **Persona**. Los textos de la interfaz no dicen "no se para" (suena mal en Argentina): "es inestable", "mantener el equilibrio".

Segunda tanda (mismo día):
- **Brazos en cadena giran desde el hombro** (torso → palito → chizito → … → maza o punta libre): `analyze` sube desde el miembro por huesos "columna" con chizitos en el aire hasta el torso y guarda el palito del hombro en `Attack.shoulder`; fuerza y carga salen de la masa, la inercia y el largo de toda la cadena (no de un cuello ni de una columna apoyada, como la de un gusano). En `planMoves` gira el segmento del hombro, pegan todas las piezas de la cadena y lo que apunta al blanco es la punta. **Latigazo:** en cada cuadro del golpe el `Fighter` mide cuánto aceleró o frenó el giro del hombro y se lo pasa, al revés, a los resortes de los tramos de adentro (`DollMotor.kickSpring`, `WHIP` 0.6, ×0.8 por tramo). Vale para mazazo y piña.
- **Topes:** el seguimiento dura como mucho 0.3 s y la vuelta 0.7 s (una cadena pesada tardaba segundos). La punta de una piña o un mazazo no baja más de lo que permite la altura del pivote, el largo, el radio de la maza y la inclinación del cuerpo (con cadena, 0.3 rad más de margen por el latigazo): antes la maza se enterraba en el plato.
- **Pivote hundido:** cada palito gira a mitad de camino entre donde sale del chizito y la punta clavada (`PIVOT_DEPTH` en `rig/buildRig.ts`; las caderas también). Girando en la salida, la parte clavada asomaba del otro lado del agujero (un subibaja). Un palito que atraviesa el chizito gira en la salida.
- **R por herramienta:** el cuerpo, el palito y el chizito ensartado guardan cada uno su orientación (antes, acostar el cuerpo dejaba el palito en "pata").
- **Patada con dos patas** (la Persona ahora patea): apoyada un instante en la otra.
- Ícono de Pelear: un guante de boxeo (relleno, toma el color del texto).

**Balance (a revisar):** 40 peleas muestras contra rivales generados (seeds 7000 + 31k, lados alternados de a 5): las muestras ganan **14 – 26** (lado 0: 24, lado 1: 16; 34 KO, 3 afuera, 3 por puntos; mediana 41 s). Con la patada solo desde 3 patas da 16 – 24: la patada de los bípedos explica unas 2 peleas. La medición de la fase 5 (22 – 18) fue con otras seeds y antes de esta fase (tolerancia de patas, pivote, cabezazo más corto, tope de la punta), así que no se sabe cuál pesó más. La Persona conecta bien (85 % de los cabezazos, 78 % de las patadas) pero recibe el doble de golpes. Para medir: `FightSim` sin dibujar desde la consola (ver notas técnicas).

Pendiente:
- La lista de golpes del modo libre usa el orden de `analyze` (por fuerza): si cambia la fuerza relativa, cambian los números.
- Revisar el balance (arriba).

---

## Notas técnicas

- **Parches de shader:** usar siempre `addShaderPatch` ([materials/shaderPatch.ts](materials/shaderPatch.ts)); Three.js admite un solo `onBeforeCompile` y la luz entre hojas y la espuma tocan el mismo shader. `patchText` avisa en desarrollo si un chunk cambió.
- **Luz:** el sol tiene que dominar sobre el ambiente (ver `LIGHT` en [scene/lighting.ts](scene/lighting.ts)); con mucho ambiente las sombras desaparecen y el plato se lava.
- **Texturas:** se generan una vez detrás del loader (dos frames de espera) y se cachean; en pantallas táctiles van a la mitad de resolución.
- **Verificación visual:** Chrome headless con la GPU real vía CDP (script `shot.mjs`, temporal) para sacar capturas con zoom y rotación de OrbitControls. Ojo: cortar la salida con `Select-Object -First` mata el proceso antes de capturar, y `--user-data-dir` tiene que ser una ruta absoluta (con una relativa Chrome no abre el puerto).
- **Fotos de las plantillas** (`builder/templates/*.webp`, 276 px): capturas de la vista Anatomía (solo en desarrollo) con el esqueleto apagado y la barra cerrada, a 1440×900 y DPR 1, recortando `x 455, y 180, 530 × 530` a escala 0.52, WebP calidad 82 (`Page.captureScreenshot` con `clip` por CDP). Si cambia un preset o el look, hay que sacarlas de nuevo.
- **Probar la pelea sin dibujar:** con el dev server andando, en cualquier página `await import("/src/components/Chizitos/fight/sim.ts")` y avanzar un `FightSim` con `step(1/60)` hasta el evento `end` (Vite sirve los módulos TS). Así se midieron duración, resultados y sesgo de lado.
- **Rendimiento (2026-12-13):** medido con Chrome headless en esta notebook (Ryzen 9 + RTX 3060 + gráfica integrada AMD). Por defecto Windows le da a Chrome la **integrada**: ahí la escena iba a ~20 fps en pantalla de alta densidad, con la 3060 a 300–500. Para el desarrollo, poner Chrome en "Alto rendimiento" (Configuración de Windows > Pantalla > Gráficos) y verificar en `chrome://gpu`.
  - Lo caro era el postproceso, no los polígonos: N8AO en "high" (64 muestras por píxel) se llevaba ~19 ms por cuadro en la integrada; el panel de r3f-perf, ~12 ms (ahora solo con `?perf`); el desenfoque corría aunque estuviera apagado. El softbox (`RectAreaLight`) cuesta ~4 ms en la integrada a DPR 2 y se dejó (el usuario quiere ver capturas antes de sacarlo). La sombra de 4096 costaba ~2 ms y se dejó por las penumbras.
  - **Calidad automática** (`scene/quality.ts`, `QualityMonitor` con `PerformanceMonitor` de drei): alta (DPR hasta 1.5, AO "medium" a media resolución: igual a la vista que "high" y cuesta un cuarto), media (DPR 1, AO "performance") y baja (DPR 0.8, sin AO). En pantallas táctiles arranca en media. No toca luces ni sombras (no recompila shaders).
  - Resultado en la integrada a DPR 2: Piezas de 29 a 50 fps, Pelear de 19 a 41 (y el automático baja a media: ~120). La malla del chizito bajó de 0.8 a 1.2 mm por arista (un gordo pasó de ~11 500 a ~5000 triángulos) sin cambio visible.
  - Lo que se midió y no hacía falta tocar: la validación del constructor (`placementProblem`) tarda ~0.8 ms por movimiento del mouse y el raycast menos de 1 ms. `frameloop="demand"` en las pestañas quietas no se usó: el monitor de calidad mediría 0 fps con la escena quieta y bajaría el nivel sin motivo.
