---
title: "Un logiciel moderne pour un vieux wattmètre de laboratoire"
date: 2025-12-14T22:00:00
lang: fr
category: Wattmetre
tags: ["Électronique"]
---
Le wattmètre de laboratoire ISW8001 d'IeS (Instruments et Systèmes) est un appareil ancien mais de bonne qualité, qui mesure des consommations très faibles. Son logiciel d'origine tourne sous Windows 3.x. Avec un agent, un peu de bidouillage et un peu de reverse engineering, je lui ai donné un logiciel moderne ; [mon billet sur combien-consomme.fr](https://combien-consomme.fr/posts/mesurer-la-consommation-avec-un-wattmetre-de-laboratoire-isw8001/) montre les mesures qu'on peut faire avec. Voici comment j'ai procédé.

![Le wattmètre ISW8001 affichant 39.6, avec les touches W, Var, PF, V et A sous l'afficheur, et des cordons rouge, bleu et noir branchés vers une prise Legrand](/pict/isw8001/face-avant.jpg)

## L'ISW8001 à l'époque

Le wattmètre se pilote par un port RS-232, en 9600 bauds, avec un contrôle de flux logiciel (Xon-Xoff) : d'après le manuel, un cordon à trois fils suffit. Le fabricant fournissait PC_WATT, un logiciel Windows 3.x écrit en Visual Basic 3, qu'on installait depuis une disquette. Le manuel en montre la fenêtre principale, qui reproduit la façade et affiche les commandes envoyées et les réponses reçues :

![La fenêtre « Wattmètre Programmable ISW8000 » : 267.4 W en grands chiffres, les touches W, VA, Cos, V et A, les calibres 50V, 150V, 500V et .16A, 1.6A, 16A avec un bouton AUTO, et un cadre « Transmission serie RS232 » où chaque commande VAS? reçoit une réponse « U3 I2 W=267.xE+0 »](/pict/isw8001/pc-watt.png)

Les mesures pouvaient aussi être enregistrées, jusqu'à 10000, à un intervalle allant de « Chaque mesure » à « 1 heure » :

![La boîte de dialogue « Options de mesure » : nombre maximum d'acquisitions 10 (1-10000), intervalle de 1 sec. choisi parmi Chaque mesure à 1 heure, et format des données Fonction, Valeur, Unité, Heure, Date](/pict/isw8001/pc-watt-options.png)

Le constructeur a été [placé en liquidation judiciaire](https://www.bodacc.fr/pages/annonces-commerciales-detail/?q.id=id:A202402302939) le 18 novembre 2024, puis radié en 2026. Son site a disparu fin mars 2025, et les pages du site refait en 2013 n'avaient déjà plus de liens de téléchargement. Le [manuel](https://web.archive.org/web/20081113070441if_/http://www.instruments-systemes.fr/telechargement/NOTICE/NOT-ISW8001.DOC) et le [logiciel](https://web.archive.org/web/20081113070510if_/http://www.instruments-systemes.fr/telechargement/SOFT/soft-isw8001.zip) ne se trouvent donc plus que sur archive.org, dans des captures de 2008.

## Le nouveau logiciel

J'ai utilisé un agent pour écrire rapidement, à partir des commandes documentées dans le manuel, un serveur node.js qui interroge le wattmètre par la liaison série et enregistre les mesures. En testant avec l'appareil, il a fallu corriger quelques erreurs du manuel :
- le manuel dit que les commandes se terminent par un retour chariot « CR = Hex 13 », mais l'appareil attend 0x0D ;
- l'appareil insère des caractères XON (0x11) et XOFF (0x13) au milieu des réponses, et le manuel n'en parle pas ;
- dans les réponses, le facteur de puissance est noté `PF`, pas `COS`.

J'ai publié une [documentation correcte du protocole](https://github.com/fqueze/serial-power-profiling/blob/main/docs/ISW8001-PROTOCOL.md), pour que quelqu'un d'autre qui écrirait un logiciel pour cet appareil puisse y arriver du premier coup.

L'interface web vient de [shelly-plus-power-profiling](https://github.com/fqueze/shelly-plus-power-profiling/), que j'utilisais déjà pour mes prises connectées : elle affiche les mesures en temps réel et les exporte au format du [Firefox Profiler](https://profiler.firefox.com/), qui sert à les visualiser et à les partager par un simple lien. J'ai ajouté une case à cocher et des boutons radio pour changer les calibres du wattmètre directement depuis la page :

![L'interface ISW 8001 Power Profiling : case « Automatic Range Selection » décochée, calibres 500V et 1.6A sélectionnés, profil de 12h8min avec des pics réguliers, médiane 7.50 W, moyenne 13.7 W, max 97.2 W](/pict/isw8001/interface.png)

À l'issue de ce premier développement, tout fonctionnait, sauf le passage en mode facteur de puissance depuis l'interface web : la commande `COS` documentée par le manuel ne marchait pas, et `PF`, inscrit sur la touche de la façade, n'était pas non plus une commande reconnue.

## La commande du facteur de puissance

J'ai eu l'idée de chercher la commande dans le binaire du logiciel officiel. Ce logiciel se télécharge sous forme de programme d'installation, dont la plupart des fichiers, y compris l'exécutable `PC_WATT.EX_`, sont compressés avec Microsoft COMPRESS ; c'est [libmspack](https://github.com/kyz/libmspack) qui a permis de les décompresser. L'outil `strings` ne trouvait pas la commande du facteur de puissance dans `PC_WATT.EXE`. J'ai donc ouvert le binaire dans un éditeur hexadécimal et repéré les commandes connues : WATT, VAR, VOLT et AMP. Entre VAR et VOLT se trouvaient les octets `50 57 46` : PWF.

<pre><code>000023A0  08 00 A4 1A 03 00 <b>56 41  52</b> 00 C0 3D 57 0D 0E 1B  |......<b>VAR</b>..=W...|
000023B0  B2 1A F0 48 86 2A CE 00  04 38 6D 39 00 35 E6 1A  |...H.*...8m9.5..|
000023C0  D7 48 9A 38 0A 00 C8 1A  04 00 6B 76 61 72 00 00  |.H.8......kvar..|
000023D0  A3 2A A2 00 C5 0E 09 07  01 00 AE 00 EE 70 F6 00  |.*...........p..|
000023E0  F0 48 FE 35 08 1B D7 48  9A 38 08 00 EE 1A 03 00  |.H.5...H.8......|
000023F0  76 61 72 00 A3 2A A2 00  C5 0E 09 07 01 00 AE 00  |var..*..........|
00002400  EE 70 F6 00 F0 48 EC 35  06 49 3E 1F EA 1B 9A 38  |.p...H.5.I>....8|
00002410  08 00 14 1B 03 00 <b>50 57  46</b> 00 C0 3D 57 0D 44 1B  |......<b>PWF</b>..=W.D.|
00002420  22 1B F0 48 9A 38 06 00  2A 1B 00 00 00 00 A3 2A  |"..H.8..*......*|
00002430  A2 00 C5 0E 09 07 01 00  AE 00 EE 70 F6 00 06 49  |...........p...I|
00002440  3E 1F EA 1B 9A 38 0A 00  4A 1B 04 00 <b>56 4F 4C 54</b>  |>....8..J...<b>VOLT</b>|
</code></pre>

Chaque commande y est précédée de sa longueur (`03 00` pour VAR et PWF) et suivie des mêmes octets `C0 3D 57 0D`. L'ordre WATT, VAR, PWF, VOLT, AMP est celui des touches de la façade (W, Var, PF, V, A), mais la touche est marquée « PF » et le manuel documente une commande `COS` : ni l'une ni l'autre ne menait à PWF.

J'ai [ajouté](https://github.com/fqueze/serial-power-profiling/commit/98e6ab1) la commande `PWF` au logiciel, et ça fonctionne !

## Les limites de l'appareil

J'ai ensuite vérifié la qualité des données produites, et la fréquence d'échantillonnage maximum. Interroger l'appareil en boucle aussi vite que possible ne donne pas plus de mesures que son mode d'envoi automatique `MA1`, qui envoie environ une mesure toutes les 470 ms, soit environ 2 Hz.

Des [mesures longues](https://combien-consomme.fr/posts/mesurer-la-consommation-avec-un-wattmetre-de-laboratoire-isw8001/#:~:text=Les%20limites%C2%A0%3A%20art%C3%A9facts%20de%20mesure) ont montré deux défauts : une mesure trop basse exactement tous les 500 échantillons, et des pics aberrants, jusqu'à presque 180 A, à chaque changement automatique de calibre. Bloquer le calibre depuis l'interface web fait disparaître ces pics.

## Le code

Le code est sur GitHub : [serial-power-profiling](https://github.com/fqueze/serial-power-profiling), et il sera possible d'y ajouter plus tard le support d'autres wattmètres prévus pour communiquer avec un ordinateur par un port série.
