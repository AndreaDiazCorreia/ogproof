# Insumo para fijar umbrales (H3.1) — calibración, n = 4 fotos

Método: percentil 99 de la distancia por región en regiones SIN editar tras recompresión/escalado (recomp q70 1600 px + escala 50 %): n = 512 regiones. Positivos: 49 regiones que tocan un recuadro editado (incluye bordes, así que subestima la detección).

| Rasgo | p99 sin editar | máx sin editar | AUC | Política actual | 
|---|---|---|---|---|
| Estructura (Hamming) | 14 | 19 | 0,61 | 12 |
| Color medio | 1 | 1 | 0,97 | 12 |
| Desvío de color | 1 | 2 | 0,97 | 12 |

Lectura:
- Color: el ruido de recompresión es ≤ 2, pero el umbral actual es 12: deja pasar edición real. Un umbral de 3 a 4 sigue con margen sobre el ruido medido.
- Estructura: ruido hasta 19 (regiones planas de foto01); 12 genera falsas alertas y, con AUC 0,61, discrimina poco. Subirlo (≈ 20) o apoyarse en flatVarianceThreshold.
- Distancia global: misma foto 0–11, otras fotos 27–38. 10 deja afuera una edición de IA (11). Un umbral de 14 a 16 mantiene brecha.

Límites: la recompresión es simulada con script, no WhatsApp real; con 4 fotos el p99 se apoya en pocas regiones planas. Confirmar con copias reales de WhatsApp antes de congelar.
