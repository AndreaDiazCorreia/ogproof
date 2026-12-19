# UOV para ogproof: investigación

Dec 19, 2026 · @Andrea Díaz

## Resumen y recomendación

UOV en su conjunto uov-Is es la única firma post-cuántica que hoy entra dentro de una marca de agua de 1024 bits: 96 bytes (768 bits) de firma, contra 200 de SQIsign y 2.420 de ML-DSA. Recomiendo adoptarla como firma del experimento de marca de agua firmada, apuntando a nivel 1 de NIST.

Lo que la hace encajar es su asimetría: firma diminuta y clave pública enorme (66 KB comprimida). En ogproof cada persona publica su clave una sola vez, así que la clave grande casi no cuesta nada. Verificar tarda \~0,1 ms, lo que permite probar miles de claves candidatas sin registro por archivo.

En seguridad, UOV básico lleva 27 años en pie y los ataques recientes (Ran 2025, Merz y Ran 2026) golpearon más a sus variantes (Rainbow, SNOVA, MAYO) que a él. Pero uov-Is está justo en el umbral de 2^143 operaciones, sin margen, y todavía no es estándar: NIST lo pasó a la ronda 3 en mayo de 2026.

El límite pasa a ser la marca de agua, no la firma. Con corrección de errores, los 1024 bits de Chunky Seal dejan \~773 útiles y la firma usa 768. El primer experimento es medir la tasa de error real tras recompresión y recortes.

## Cómo funciona UOV

UOV firma resolviendo un sistema de ecuaciones cuadráticas que para cualquiera es difícil, pero que para quien tiene la clave secreta se vuelve lineal. Lo propusieron Kipnis, Patarin y Goubin en 1999, como arreglo del esquema “Oil and Vinegar” balanceado de Patarin (1997), que Kipnis y Shamir rompieron en 1998.

**El problema difícil.** La clave pública es una lista de m polinomios cuadráticos en n variables sobre un cuerpo finito chico (GF(16) en uov-Is). Firmar un mensaje es encontrar un vector s tal que P(s) = t, donde t es el hash del mensaje. Resolver sistemas cuadráticos aleatorios es NP-difícil en general (problema MQ) y no se conoce algoritmo cuántico que lo acelere más allá de Grover.

**La trampa (oil y vinegar).** Las n variables se dividen en v de “vinagre” y m de “aceite”. La clave secreta es un subespacio O de dimensión m (el “espacio de aceite”) donde todos los polinomios públicos se anulan. Dicho más intuitivamente: en el mapa secreto nunca aparece un término aceite por aceite. Entonces, si fijás los vinagres al azar, cada ecuación queda lineal en los aceites, y resolver un sistema lineal de m×m es trivial. El nombre viene de ahí: el aceite y el vinagre no se mezclan entre sí.

**Por qué “unbalanced”.** Con tantos vinagres como aceites (v = m), Kipnis y Shamir encontraron el espacio O con álgebra lineal. Con más vinagres que aceites (en la práctica v ≈ 1,5 a 2 veces m), ese ataque se vuelve exponencial. uov-Is usa n = 160, m = 64, v = 96.

**Firmar, paso a paso** (según la [especificación de ronda 3](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf)):

1. Elegir una sal aleatoria de 128 bits y calcular t = Hash(mensaje ‖ sal).
2. Derivar los vinagres de forma pseudoaleatoria a partir del mensaje, la sal, la semilla secreta y un contador.
3. Resolver el sistema lineal en los aceites. Si la matriz es singular (probabilidad ≈ 1/16), subir el contador y reintentar.
4. La firma es el vector s (160 elementos de 4 bits = 80 bytes) más la sal (16 bytes): 96 bytes.

**Verificar** es simplemente evaluar los m polinomios públicos en s y comparar con Hash(mensaje ‖ sal). No hay que resolver nada, por eso es rapidísimo, pero sí hay que tener la clave pública entera a mano.

La consecuencia de diseño que más nos importa: la firma es chica porque es solo una solución del sistema, mientras que la clave pública es enorme porque es el sistema entero (64 polinomios con \~13.000 coeficientes cada uno).

## Parámetros y tamaños

Para ogproof el conjunto que importa es uov-Is: firma de 96 bytes (768 bits), la más chica de todos los candidatos post-cuánticos, con clave pública de 66.576 bytes en su versión comprimida (pkc). Datos de la [especificación de ronda 3](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf) y de [liboqs](https://openquantumsafe.org/liboqs/algorithms/sig/uov).

| Conjunto | Nivel NIST | Cuerpo | n / m / v | Firma (bytes) | Clave pública pkc (bytes) | Clave pública clásica (bytes) |
| --- | --- | --- | --- | --- | --- | --- |
| uov-Is | 1 | GF(16) | 160 / 64 / 96 | 96 | 66.576 | 412.160 |
| uov-Ip | 1 | GF(256) | 119 / 45 / 74 | 135 | (ver spec R3) | 321.300 |
| uov-III | 3 | GF(256) | 193 / 72 / 121 | 209 | (ver spec R3) | 1.347.912 |
| uov-V | 5 | GF(256) | 259 / 96 / 163 | 275 | (ver spec R3) | 3.232.320 |

Cada conjunto tiene tres variantes que producen firmas idénticas y son interoperables. La clásica guarda la clave pública expandida (más rápida para verificar). La pkc guarda casi toda la clave pública como una semilla y la expande al verificar, por eso pesa 6 veces menos. La pkc+skc además reduce la clave secreta a una semilla de 32 bytes, a cambio de firmar unas 5 veces más lento.

**Velocidad de uov-Is** (mediana de ciclos de CPU en Skylake, según la spec R3): firmar 120.526 ciclos (pkc) o 520.234 (pkc+skc); verificar 60.660 (clásica) o 286.888 (pkc); generar claves alrededor de 4 millones. Traducido a algo tangible, en una CPU de 3 GHz verificar una firma con pkc tarda unos 0,1 milisegundos, así que verificar contra miles de claves candidatas es viable.

Ojo con una trampa práctica: en ronda 3 cambiaron los parámetros de Ip, III y V (para compensar el ataque “wedge”, ver la sección de seguridad), pero no los de Is. Algunas librerías todavía traen los de ronda 2; por ejemplo [liboqs-js](https://open-quantum-safe.github.io/liboqs-js) lista uov-Ip con firma de 128 bytes en vez de 135. Para uov-Is las dos rondas coinciden.

## Historia de seguridad y ataques

UOV básico lleva 27 años sin romperse, y uov-Is sigue en su nivel objetivo: según la spec de ronda 3, su ataque más barato cuesta 2^143 operaciones (búsqueda de colisiones), justo el umbral del nivel 1 de NIST. Lo que sí pasó es que desde 2020 los ataques fueron comiendo margen de seguridad, y que sus primos con más estructura (Rainbow, SNOVA, MAYO) recibieron golpes fuertes.

| Fecha | Trabajo | Qué hizo | Efecto sobre uov-Is |
| --- | --- | --- | --- |
| 2026 | [Merz y Ran, matrices Schur–Macaulay](https://eprint.iacr.org/2026/2181) | Ataque algebraico que aplica a casi todos los parámetros de ronda 2 de UOV, MAYO, SNOVA y QR-UOV; varios de MAYO quedaron bajo su nivel y MAYO subió parámetros | Ninguno adicional: los autores dicen que en UOV no mejora al ataque wedge |
| 2026 | [Ikematsu y Furue](https://eprint.iacr.org/2026/1620) | Extiende el ataque de Ran a casos donde fallaba; baja SNOVA nivel 1 a 2^103 | No reportan resultados nuevos sobre UOV |
| 2026 | [Ding, Guo y Yang, efectos de memoria](https://eprint.iacr.org/2026/1819) | Argumenta que contar la memoria como gratis sobreestima los ataques; propone parámetros alternativos por si NIST no se convence | Defensa: dicen que Is, Ip y III son suficientemente seguros |
| 2026 | [Fallo electromagnético único](https://eprint.iacr.org/2026/154) | Con una firma buena y una con fallo inyectado se recupera la clave secreta | Ataque a la implementación, requiere acceso físico al dispositivo que firma |
| 2025 | [Bauer, De Santis y Koleci, ataques por fallos](https://eprint.iacr.org/2025/2101) | Clock glitching barato recupera claves de MAYO y PROV (variantes deterministas) | Mismo tipo de riesgo físico |
| 2025 | [Ran, “Wedges, oil, and vinegar”](https://eprint.iacr.org/2025/1143) | Usa álgebra exterior en característica 2; baja Ip 4 bits, III 11, V 20, MAYO2 28 | Wedge cuesta 2^158 para Is, no es el ataque limitante; por esto cambiaron Ip, III y V en ronda 3 |
| 2022 | [Beullens, “Breaking Rainbow takes a weekend on a laptop”](https://eprint.iacr.org/2022/214.pdf) | Rompe Rainbow nivel 1 en \~53 horas en una laptop | El autor afirma que no aplica a UOV básico |
| 2020 | [Beullens, ataque de intersección](https://eprint.iacr.org/2020/1343) | Nuevo ataque a UOV y Rainbow que redujo seguridad de ambos | Ya contemplado: intersección cuesta 2^176 para Is |
| 1999 | Kipnis, Patarin y Goubin | Proponen UOV con v > m para escapar del ataque de Kipnis–Shamir de 1998 | Origen del esquema |

**Cómo leer esto.** El patrón es que la estructura extra (capas en Rainbow, matrices en SNOVA, “whipping” en MAYO) es lo que se rompe, mientras que UOV puro solo pierde algunos bits de margen y se corrige agrandando parámetros. Los costos de la spec para uov-Is en modelo RAM son: colisión 143, ataque directo 162, Kipnis–Shamir 153, intersección 176, wedge 158 bits. La propia spec advierte que varias de estas estimaciones se apoyan en conjeturas heurísticas con contraejemplos conocidos, así que la cifra exacta puede moverse.

**Los ataques físicos** importan menos en nuestro caso, porque quien firma es el autor en su propio dispositivo, y un atacante con acceso físico ya podría robar la clave por otros medios. Sí descartan firmar en hardware compartido o en un servidor que alguien pueda manipular.

## Alternativas cercanas

Solo uov-Is entra en el presupuesto de la marca de agua; el siguiente más chico (SNOVA de 106 bytes) tiene un historial de ataques mucho peor, y SQIsign creció a 200 bytes en su versión de ronda 3. Los nueve candidatos de la [ronda 3 de NIST](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/hn_zYY32CgAJ) (anunciada el 14 de mayo de 2026) son FAEST, HAWK, MAYO, MQOM, QR-UOV, SDitH, SNOVA, SQIsign y UOV.

| Esquema (nivel 1) | Firma (bytes) | Clave pública (bytes) | Familia | Nota para ogproof |
| --- | --- | --- | --- | --- |
| [UOV](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf) Is-pkc | 96 | 66.576 | Multivariada | Entra. La clave grande no importa porque se publica una vez por persona |
| [SNOVA](https://blog.cloudflare.com/another-look-at-pq-signatures/) (37,17,2) | 106 | 9.842 | Multivariada (UOV con matrices) | Casi entra, pero sus parámetros ya cayeron a 2^103 ([Ikematsu y Furue](https://eprint.iacr.org/2026/1620)) |
| [UOV](https://openquantumsafe.org/liboqs/algorithms/sig/uov) Ip-pkc | 135 | \~43.000 | Multivariada | No entra en 1024 bits con corrección de errores |
| [QR-UOV](https://blog.cloudflare.com/another-look-at-pq-signatures/) I | 157 | 23.657 | Multivariada | No entra |
| [MAYO](https://blog.cloudflare.com/another-look-at-pq-signatures/) two | 180 | 5.488 | Multivariada (UOV “whipped”) | No entra; parámetros subidos en 2026 tras [Merz y Ran](https://eprint.iacr.org/2026/2181) |
| [SQIsign](https://sqisign.org/) v3.0 | 200 | 83 | Isogenias | No entra; clave diminuta, pero firmar cuesta \~94 millones de ciclos |
| [HAWK](https://blog.cloudflare.com/another-look-at-pq-signatures/) 512 | 555 | 1.024 | Retículos | No entra |
| [FN-DSA](https://blog.cloudflare.com/another-look-at-pq-signatures/) 512 | 666 | 897 | Retículos (estándar en camino) | No entra |
| [ML-DSA](https://blog.cloudflare.com/another-look-at-pq-signatures/) 44 | 2.420 | 1.312 | Retículos (FIPS 204) | No entra; sigue siendo la opción para el manifiesto |

Los tamaños de SNOVA, QR-UOV, MAYO, HAWK y ML-DSA vienen de la [comparación de Cloudflare](https://blog.cloudflare.com/another-look-at-pq-signatures/) (noviembre 2024) y pueden haber cambiado en ronda 3. Los de UOV y SQIsign son de sus especificaciones actuales.

Hay un dato que corrige el informe anterior: allí se tomó SQIsign con 148 bytes (1184 bits) como la mejor opción. La versión 3.0 de SQIsign (1 de septiembre de 2026) firma con 200 bytes, así que queda todavía más lejos, y UOV pasa a ser la única candidata realista.

## Cómo encaja en la marca de agua de ogproof

La firma de uov-Is entra en Chunky Seal, pero justo: de 1024 bits crudos quedan unos 773 útiles tras la corrección de errores, y la firma ocupa 768. No queda lugar para nada más, ni siquiera un identificador de clave.

**De dónde salen los números.** [Chunky Seal](https://arxiv.org/html/2510.12812v2) (Petrov, Fernandez, Souček y Elsahar, Meta) embebe 1024 bits crudos, sin código corrector. Su exactitud por bit es 99,74% limpia, 98,79% tras JPEG 50–80 y 98,25% ± 1,75 tras recortes de 77–95%. O sea que en una imagen recortada esperamos unos 18 bits erróneos de 1024, y en el peor caso razonable unos 36. La firma no tolera ni un bit mal, así que hay que envolverla en un código corrector. Con un código BCH de largo 1023, cada error corregible cuesta unos 10 bits de paridad.

| Renglón | Bits |
| --- | --- |
| Capacidad cruda de Chunky Seal | 1024 |
| Paridad BCH para corregir \~25 errores (2,4%) | \~250 |
| Carga útil disponible | \~773 |
| Firma uov-Is (80 bytes de solución + 16 de sal) | 768 |
| Sobrante | \~5 |

Corregir 25 errores cubre JPEG y recortes típicos, pero no el peor caso de recortes fuertes (\~36 errores). Este es el primer experimento a correr: medir la tasa real de error con nuestras transformaciones (WhatsApp, capturas de pantalla, recortes) y ver si alcanza.

**Qué se firma.** El mensaje no puede ser el archivo, porque cambia con cada recompresión. Se firma un hash del contenido perceptual estabilizado con un extractor difuso, como planteó el informe anterior: m = Hash(etiqueta de dominio ‖ huella perceptual estable). Esto además frena el “ataque de copia”: si alguien extrae la marca de una foto y la pega en otra, la firma no verifica contra la huella de la imagen nueva. La marca invisible (PSNR \~45 dB) cambia la imagen muy poco, así que el extractor difuso debería absorber ese cambio; hay que confirmarlo.

**Cómo verifica alguien sin registro.**

1. Extrae los 1024 bits de la imagen con el detector de Chunky Seal.
2. Decodifica BCH y obtiene los 96 bytes de firma (o falla: “no hay marca legible”).
3. Calcula la huella perceptual de la imagen que tiene en mano.
4. Prueba la firma contra las claves públicas que conoce (la del autor que dice ser, o un directorio). Cada verificación con pkc cuesta \~0,1 ms, así que probar 10.000 claves es un segundo.

**Por qué la clave grande no molesta.** Cada persona publica su clave una sola vez (66 KB, menos que una foto chica) en su web, perfil o un directorio. Esa es exactamente la condición que [Cloudflare](https://blog.cloudflare.com/another-look-at-pq-signatures/) señala como el caso ideal de UOV: cuando la clave pública se conoce de antemano y no viaja con cada firma.

**El costo escondido** está del lado de la marca de agua, no de la firma: Chunky Seal tiene \~1.800 millones de parámetros (embebedor 1.023M, extractor 774M) y fue entrenado a 256×256 px. Eso implica GPU y no corre en un navegador. La firma UOV en sí es barata en cualquier lado.

## Implementaciones disponibles

Para experimentar ya, lo más directo es liboqs (C, con bindings a Rust, Python y JS/WASM), que empaqueta el código oficial de pqov con parámetros de ronda 3. Ninguna está auditada ni recomendada para producción.

| Implementación | Lenguaje | Versión de UOV | Para qué sirve | Advertencias |
| --- | --- | --- | --- | --- |
| [pqov](https://github.com/pqov/pqov) | C (ref, AVX2, NEON) | Oficial del equipo UOV | Fuente canónica, benchmarks | Dominio público; la página no indica versiones etiquetadas |
| [liboqs](https://openquantumsafe.org/liboqs/algorithms/sig/uov) | C | Ronda 3 (pqov commit fac2ec1) | Prototipos serios, CLI, OpenSSL vía oqs-provider | Soporte tier 3, mantenimiento “best effort”; NEON no pasa los chequeos de tiempo constante |
| [liboqs-rust](https://github.com/rosenpass/liboqs-rust) | Rust | La de liboqs | Pipeline de investigación en Rust | Wrapper; hereda el estado de liboqs |
| [liboqs-js](https://open-quantum-safe.github.io/liboqs-js) | JS + WASM | Mezcla: Is coincide, Ip/III/V muestran tamaños de ronda 2 | Demo en navegador o Node | Explícitamente “investigación y prototipos”; hay que llamar destroy() y las claves no se borran solas |
| [uov-py](https://github.com/mjosaarinen/uov-py) | Python | Ronda 1 (Is no cambió) | Entender el algoritmo leyendo \~un archivo; pasa los vectores de prueba | Sin optimizar, solo didáctico |

Para el experimento recomiendo uov-py para estudiar el algoritmo y liboqs (desde Python o Rust) para el pipeline real junto a Chunky Seal, que corre en PyTorch.

## Riesgos y preguntas abiertas

El riesgo principal no es que UOV se rompa mañana, sino que el margen es nulo: si un ataque futuro obliga a subir parámetros, la firma crece y deja de entrar en la marca de agua.

- **Margen criptográfico cero.** uov-Is está exactamente en 2^143, el mínimo del nivel 1. Si NIST pide más, el siguiente tamaño razonable (Ip, 135 bytes) ya no entra. Conviene diseñar el formato con un byte de versión de algoritmo (si cabe) o dejar la versión implícita en el dominio del hash.
- **No es estándar todavía.** La ronda 3 dura unos dos años desde mayo de 2026, así que un estándar no llegaría antes de 2028. Para investigación está bien; para un producto habría que planear migración.
- **Margen de canal cero.** 768 bits de firma dejan \~5 bits libres después de la corrección de errores. Recortes fuertes probablemente rompan la decodificación. Pregunta: ¿se puede subir la capacidad combinando varias regiones de la imagen, o usar decodificación blanda en vez de BCH?
- **¿Se puede achicar la sal?** 16 de los 96 bytes son la sal aleatoria, que sostiene la prueba de seguridad (evita que firmar dos veces lo mismo filtre información). Achicarla no está respaldado por la spec; sería un tema de investigación en sí mismo y no lo recomiendo sin un criptógrafo.
- **Ataques físicos.** Un solo fallo inyectado recupera la clave ([2026/154](https://eprint.iacr.org/2026/154)). Firmar solo en el dispositivo propio del autor.
- **El cuello de botella real es la marca.** Chunky Seal necesita GPU, no está pensado para resistir a un atacante que conoce el modelo, y su robustez a recortes es la más floja. La firma ya no es el problema; la marca sí.
- **Pregunta abierta para Andrea:** ¿aceptamos nivel 1 (equivalente a AES-128) como objetivo del experimento? Es lo que permite que todo entre.

## Fuentes para revisar

En orden de lectura sugerido, de lo más accesible a lo más técnico. Todas fueron abiertas para este documento, salvo el paper original de 1999 citado en la historia.

1. [Cloudflare, “A look at the latest post-quantum signature standardization candidates”](https://blog.cloudflare.com/another-look-at-pq-signatures/) (nov 2024). Panorama de todos los candidatos con tabla de tamaños y opinión sobre cuándo conviene UOV.
2. [Wikipedia, Unbalanced oil and vinegar scheme](https://en.wikipedia.org/wiki/Unbalanced_oil_and_vinegar_scheme). Intuición corta de la trampa lineal. Las fechas de 1997–1999 de este documento vienen del paper original de Kipnis, Patarin y Goubin (Eurocrypt 1999), que no abrí para esta versión.
3. [uov-py de Saarinen](https://github.com/mjosaarinen/uov-py). El algoritmo entero en un archivo de Python legible.
4. [Especificación UOV ronda 3](https://csrc.nist.gov/csrc/media/Projects/pqc-dig-sig/documents/UOV_Specification_R3.pdf). Algoritmos exactos, parámetros, tabla de costos de ataques y rendimiento. La fuente principal.
5. [Anuncio de la ronda 3 de NIST](https://groups.google.com/a/list.nist.gov/g/pqc-forum/c/LXoTAe5AN78/m/hn_zYY32CgAJ) (14 may 2026) y [NIST IR 8610](https://csrc.nist.gov/pubs/ir/8610/final), el informe de estado de la ronda 2.
6. [Beullens 2022, “Breaking Rainbow takes a weekend on a laptop”](https://eprint.iacr.org/2022/214.pdf). Por qué Rainbow cayó y UOV no.
7. [Beullens 2020, ataque de intersección](https://eprint.iacr.org/2020/1343).
8. [Ran 2025, “Wedges, oil, and vinegar”](https://eprint.iacr.org/2025/1143). El ataque que forzó cambios en ronda 3.
9. [Ding, Guo y Yang 2026, efectos de memoria](https://eprint.iacr.org/2026/1819). La defensa del equipo UOV.
10. [Ikematsu y Furue 2026](https://eprint.iacr.org/2026/1620) y [resumen de cronokirby](https://cronokirby.com/refs/2026-08-extending-the-applicability-of-algebraic-key-recovery-attacks-on-the-uov-signature-scheme.html). Extensión del ataque, golpe a SNOVA.
11. [Merz y Ran 2026, matrices Schur–Macaulay](https://eprint.iacr.org/2026/2181). El ataque más reciente a toda la familia.
12. [Bauer, De Santis y Koleci 2025, ataques por fallos](https://eprint.iacr.org/2025/2101) y [fallo electromagnético único 2026](https://eprint.iacr.org/2026/154). Riesgos de implementación.
13. [Página de UOV en liboqs](https://openquantumsafe.org/liboqs/algorithms/sig/uov), [pqov](https://github.com/pqov/pqov), [liboqs-js](https://open-quantum-safe.github.io/liboqs-js), [liboqs-rust](https://github.com/rosenpass/liboqs-rust). Para construir.
14. [SQIsign](https://sqisign.org/). Tamaños actuales de la alternativa por isogenias (v3.0).
15. [Petrov et al., “We Can Hide More Bits” (Chunky Seal)](https://arxiv.org/html/2510.12812v2). Capacidad y robustez de la marca de agua donde va la firma.
