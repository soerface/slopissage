// The words on the table. Nearly all of them have several meanings, because that is what makes a
// picture lead the wrong way. Such double meanings don't survive translation, so each language has
// its own list.
//
// Each entry: word = its meanings in the other language. All of these are forbidden in prompts too,
// if the room forbids the words on the table.

const GERMAN = `
Absatz=heel,paragraph; Abzug=trigger,extractor hood; Akt=nude,act; Angel=fishing rod,hinge; Anhänger=trailer,pendant,fan; Anker=anchor; Anlage=stereo,plant; Arm=arm,poor; Ass=ace; Atlas=atlas;
Aufzug=elevator,lift,outfit; Auflauf=casserole,crowd; Auge=eye; Ausguss=sink,spout; Bahn=railway,lane; Balken=beam; Ball=ball; Band=ribbon,band,tape; Bande=gang; Bank=bank,bench;
Barren=parallel bars,ingot; Bart=beard; Batterie=battery; Bauer=farmer,pawn; Becken=basin,pelvis,cymbal; Berliner=doughnut,donut; Besen=broom; Bienenstich=bee sting; Birne=pear,light bulb; Blase=bubble,blister,bladder;
Blatt=leaf,leaves,sheet; Blitz=lightning,flash; Block=block,notepad; Blume=flower; Blüte=blossom,counterfeit; Bock=billy goat,buck; Boden=floor,ground; Bogen=bow,arch; Börse=stock exchange,purse; Boxer=boxer;
Brand=fire,brand; Brause=shower,lemonade; Bremse=brake,horsefly; Brille=glasses,toilet seat; Bruch=fraction,break; Brücke=bridge; Bulle=bull,cop; Busch=bush; Chip=chip,crisp; Dame=lady,queen,checkers;
Decke=blanket,ceiling; Dichtung=poetry,gasket; Dietrich=picklock; Dose=can,socket; Drachen=kite,dragon; Eichel=acorn; Eis=ice; Elf=elf,eleven; Ente=duck; Erde=earth,soil;
Fach=compartment,subject; Fahne=flag; Falle=trap; Fassung=light socket,composure; Feder=feather,spring; Feige=fig; Feld=field,square; Fessel=shackle,ankle; Feuer=fire; Figur=figure;
Filter=filter; Fingerhut=thimble,foxglove; Flasche=bottle; Fliege=fly,bow tie; Flöte=flute; Flügel=wing,grand piano; Fuge=fugue,gap; Funken=spark; Futter=feed,lining; Gabel=fork;
Gang=corridor,gear,course; Geist=ghost,mind; Gericht=court,dish; Geschoss=bullet,storey; Gitter=grid,bars; Glas=glass,jar; Glocke=bell; Golf=golf,gulf; Grille=cricket; Hahn=rooster,tap,faucet;
Hamburger=hamburger,burger; Hammer=hammer; Harz=resin; Heft=notebook,handle; Heide=heath,pagan; Hering=herring,tent peg; Himmel=sky,heaven; Hof=yard,court; Horn=horn; Hörnchen=croissant,squirrel;
Hut=hat; Jäger=hunter,fighter jet; Jaguar=jaguar; Jungfrau=virgin,virgo; Käfer=beetle; Kamm=comb,crest; Kanal=canal,channel; Kanone=cannon; Kanzel=pulpit,cockpit; Kapelle=chapel,band;
Kapsel=capsule; Karte=card,map; Kater=tomcat,hangover; Kegel=cone,bowling pin; Keks=cookie,biscuit; Kerze=candle,spark plug; Kessel=kettle,cauldron; Kette=chain,necklace; Kiefer=pine,jaw; Kiel=keel,quill;
Kippe=cigarette butt,dump; Kiwi=kiwi; Klammer=clothes peg,bracket; Klappe=flap,clapperboard; Knopf=button; Kohl=cabbage; Kohle=coal,cash; Kolben=piston,flask; König=king; Kopf=head;
Korb=basket; Korn=grain,schnapps; Krabbe=shrimp,crab; Krebs=crab,cancer; Kreis=circle,district; Kreuz=cross,clubs; Kreuzer=cruiser; Krone=crown; Kuckuck=cuckoo; Kugel=ball,bullet,sphere;
Laden=shop,shutter; Lager=camp,warehouse; Lama=llama,lama; Laster=truck,vice; Läufer=runner,bishop; Leiste=strip,groin; Leiter=ladder,conductor,boss; Linse=lens,lentil; Loch=hole; Löffel=spoon;
Löwe=lion,leo; Löwenzahn=dandelion; Magazin=magazine; Mandel=almond,tonsil; Mangel=shortage,mangle; Mantel=coat; Marke=brand,stamp; Mars=mars; Maschine=machine; Mast=mast,pylon;
Maus=mouse,mice; Melone=melon,bowler hat; Messe=trade fair,mass; Mine=mine,pencil lead; Mond=moon; Mörser=mortar; Mühle=mill; Muschel=shell,mussel; Mutter=mother,nut; Nadel=needle;
Nagel=nail; Netz=net,web; Niete=rivet,loser; Note=grade,musical note; Null=zero; Nuss=nut; Ofen=oven,stove; Orange=orange; Ordner=folder,steward; Orden=medal,monastic order;
Orgel=organ; Palette=palette,pallet; Panzer=tank,shell; Pass=passport,mountain pass; Patrone=cartridge; Pension=guesthouse,pension; Perle=pearl; Pfanne=pan; Pfeife=whistle,pipe; Pfeil=arrow,dart;
Pflaster=band-aid,pavement; Pfund=pound; Pickel=pimple,ice axe; Pilz=mushroom,fungus; Pinsel=brush; Platte=record,plate; Platz=square,seat; Pol=pole; Pony=pony,fringe,bangs; Post=mail,post office;
Presse=press; Pumpe=pump; Punkt=point,dot; Puppe=doll,pupa; Quelle=spring,source; Rad=wheel,bike,cartwheel; Radler=cyclist,shandy; Rahmen=frame; Rakete=rocket; Rasen=lawn,speeding;
Raster=grid; Raupe=caterpillar; Reif=ripe,frost; Reifen=tyre,tire,hoop; Rezept=recipe,prescription; Riegel=bolt,candy bar; Riemen=strap,oar; Ring=ring; Ritter=knight; Rock=skirt,rock music;
Rohr=pipe,tube; Rolle=roll,role; Rost=rust,grate; Rute=rod; Sack=sack; Salat=salad,lettuce; Satz=sentence,jump; Säule=column,pillar; Schale=bowl,peel; Schalter=switch,counter;
Scheibe=disc,pane,slice; Schein=banknote,shine; Schicht=layer,shift; Schiff=ship,nave; Schild=shield,sign; Schimmel=mould,mold,white horse; Schirm=umbrella,screen; Schlag=blow,punch; Schlange=snake,queue; Schleife=bow,loop;
Schleuder=slingshot,spin dryer; Schloss=castle,lock; Schlüssel=key,wrench; Schnecke=snail; Schnitt=cut; Schotter=gravel; Schraube=screw; Schuppen=shed,scales,dandruff; Schwalbe=swallow; Schwamm=sponge;
Schwarm=swarm,crush; See=lake,sea; Seite=page,side; Sirene=siren; Skorpion=scorpion; Sohle=sole; Speicher=attic,memory; Spiegel=mirror; Spinne=spider; Spion=spy,peephole;
Spitze=tip,lace; Sprung=jump,crack; Spur=track,lane; Stamm=trunk,tribe; Star=star,starling; Steinbock=ibex,capricorn; Stempel=stamp; Stern=star; Steuer=tax,steering wheel; Stich=sting,stitch,engraving;
Stiefel=boot; Stier=bull,taurus; Stift=pen,pencil; Stock=stick,floor; Stoff=fabric,drugs; Stollen=tunnel,fruit cake; Strahl=ray,beam; Strauß=ostrich,bouquet; Strom=electricity,stream; Strudel=whirlpool,strudel;
Stuhl=chair; Tafel=blackboard,chocolate bar; Taube=dove,pigeon; Tau=dew,rope; Teller=plate; Tempo=speed,tissue; Toast=toast; Ton=clay,sound; Tonne=barrel,bin,ton; Tor=goal,gate;
Traube=grape; Trommel=drum; Turm=tower,rook; Umschlag=envelope,compress; Veilchen=violet,black eye; Verband=bandage,association; Virus=virus; Waage=scales,libra; Wache=guard; Wanze=bug;
Watt=watt,mudflat; Weide=willow,pasture; Welle=wave; Wiener=sausage,viennese; Wirbel=vertebra,whirl; Wolf=wolf,wolves,mincer; Wurf=throw,litter; Wurm=worm; Wurzel=root; Zahn=tooth,teeth;
Zapfen=cone,tap; Zelle=cell; Zirkel=compass; Zitrone=lemon; Zoll=customs,inch; Zug=train,draught; Zunge=tongue; Zwerg=dwarf,gnome; Zwiebel=onion,bulb; Zwilling=twin,gemini;
Zylinder=top hat,cylinder
`;

const ENGLISH = `
Anchor=Anker; Angle=Winkel; Arch=Bogen; Arm=Arm; Ball=Ball; Band=Band,Kapelle; Bank=Bank,Ufer; Bar=Bar,Riegel; Bark=Rinde,bellen; Barrel=Fass,Lauf;
Base=Basis,Sockel; Bass=Bass,Barsch; Bat=Fledermaus,Schläger; Battery=Batterie; Beam=Strahl,Balken; Bear=Bär; Bed=Bett,Beet; Bell=Glocke; Bill=Rechnung,Schnabel; Block=Block,Klotz;
Blow=blasen,Schlag; Board=Brett,Tafel; Bolt=Bolzen,Blitz; Bond=Anleihe,Bindung; Boot=Stiefel; Bow=Bogen,Schleife,Bug; Bowl=Schüssel; Box=Kiste,boxen; Branch=Ast,Filiale; Brand=Marke,Brandzeichen;
Break=Pause,Bruch; Bridge=Brücke; Brush=Bürste,Pinsel; Buck=Bock,Dollar; Bug=Käfer,Wanze; Bulb=Glühbirne,Zwiebel; Bull=Bulle,Stier; Button=Knopf; Cabinet=Schrank,Kabinett; Calf=Kalb,Wade;
Can=Dose; Cap=Kappe,Deckel; Cape=Umhang,Kap; Capital=Hauptstadt,Kapital; Card=Karte; Case=Koffer,Fall; Cast=Gips,Besetzung; Cell=Zelle; Chain=Kette; Change=Wechselgeld;
Charge=Ladung; Check=Scheck,Schach; Chest=Truhe,Brust; Chip=Chip,Splitter; Clip=Klammer; Club=Keule,Verein; Coach=Trainer,Kutsche; Coat=Mantel; Cold=Erkältung,kalt; Column=Säule,Spalte;
Compass=Kompass,Zirkel; Conductor=Dirigent,Schaffner; Cone=Kegel,Zapfen,Eiswaffel; Copper=Kupfer; Cork=Korken; Corn=Mais,Hühnerauge; Counter=Theke,Zähler; Court=Gericht,Hof; Cover=Decke,Umschlag; Crab=Krabbe;
Crane=Kran,Kranich; Cricket=Grille; Cross=Kreuz; Crown=Krone; Cue=Queue,Stichwort; Current=Strömung,Strom; Cycle=Fahrrad,Zyklus; Date=Dattel,Verabredung; Deck=Deck,Kartenspiel; Diamond=Diamant,Raute;
Dice=Würfel; Dish=Gericht,Schüssel; Dock=Dock; Draft=Entwurf,Zugluft; Drill=Bohrer; Drive=Laufwerk,fahren; Drop=Tropfen; Drum=Trommel; Duck=Ente; Ear=Ohr,Ähre;
Engine=Motor; Eye=Auge; Fair=Jahrmarkt,gerecht; Fall=Herbst,Sturz; Fan=Fächer,Ventilator; Fence=Zaun,Hehler; Field=Feld; File=Akte,Feile; Film=Film; Fire=Feuer;
Flat=Wohnung,flach; Fly=Fliege; Foot=Fuß; Fork=Gabel; Frame=Rahmen; Fuse=Sicherung,Zünder; Gear=Zahnrad,Gang; Ghost=Geist; Glass=Glas; Glasses=Brille,Gläser;
Grave=Grab; Green=grün; Ground=Boden; Gum=Kaugummi,Zahnfleisch; Hammer=Hammer; Hand=Hand,Zeiger; Head=Kopf; Hook=Haken; Horn=Horn,Hupe; Horse=Pferd;
Ice=Eis; Iron=Eisen,Bügeleisen; Jack=Bube,Wagenheber; Jam=Marmelade,Stau; Jet=Düse; Joint=Gelenk; Key=Schlüssel,Taste; Kid=Kind,Zicklein; King=König; Kite=Drachen,Milan;
Knight=Ritter,Springer; Ladder=Leiter; Lap=Schoß,Runde; Lead=Blei,Leine; Leaf=Blatt; Lemon=Zitrone; Letter=Brief,Buchstabe; Light=Licht,leicht; Limb=Glied,Ast; Line=Linie,Schlange;
Link=Verbindung; Lock=Schloss,Locke; Log=Baumstamm,Logbuch; Marble=Murmel,Marmor; March=März,Marsch; Mark=Markierung; Mass=Messe,Masse; Match=Streichholz,Spiel; Medium=Medium; Mercury=Quecksilber,Merkur;
Mine=Mine,Bergwerk; Mint=Minze,Münzanstalt; Mole=Maulwurf,Muttermal; Mortar=Mörser,Mörtel; Mount=Berg; Mouse=Maus; Mug=Becher; Nail=Nagel; Needle=Nadel; Net=Netz;
Note=Notiz,Note; Novel=Roman; Nut=Nuss,Mutter; Orange=Orange; Organ=Orgel,Organ; Palm=Palme,Handfläche; Pan=Pfanne; Park=Park,parken; Pass=Pass; Patch=Flicken,Beet;
Pen=Stift,Gehege; Pepper=Pfeffer,Paprika; Pin=Stecknadel,Kegel; Pipe=Rohr,Pfeife; Pit=Grube,Kern; Pitch=Spielfeld,Pech; Pitcher=Krug,Werfer; Plane=Flugzeug,Hobel; Plant=Pflanze,Fabrik; Plate=Teller,Platte;
Play=Theaterstück; Plot=Handlung,Grundstück; Plug=Stecker,Stöpsel; Point=Punkt,Spitze; Pole=Pol,Stange; Pool=Schwimmbecken,Billard; Port=Hafen,Portwein; Post=Post,Pfosten; Pound=Pfund; Press=Presse;
Pump=Pumpe; Punch=Schlag,Locher,Bowle; Pupil=Pupille,Schüler; Queen=Königin,Dame; Racket=Schläger,Krach; Record=Schallplatte,Rekord; Ring=Ring; Rock=Fels; Rocket=Rakete,Rucola; Roll=Rolle,Brötchen;
Root=Wurzel; Row=Reihe,rudern; Ruler=Lineal,Herrscher; Saddle=Sattel; Safe=Tresor,sicher; Scale=Waage,Schuppe; School=Schule,Schwarm; Screen=Bildschirm; Screw=Schraube; Seal=Robbe,Siegel;
Shed=Schuppen; Shell=Muschel,Schale; Ship=Schiff; Shot=Schuss,Spritze; Sink=Spüle,sinken; Slide=Rutsche; Slip=Zettel,ausrutschen; Slug=Nacktschnecke; Sole=Seezunge,Sohle; Spade=Spaten,Pik;
Spell=Zauberspruch; Spring=Frühling,Feder,Quelle; Spy=Spion; Square=Quadrat,Platz; Squash=Kürbis; Stable=Stall,stabil; Staff=Stab,Personal; Stamp=Briefmarke,Stempel; Star=Stern,Star; Steer=lenken,Ochse;
Stick=Stock; Stool=Hocker; Strike=Streik,Schlag; String=Schnur,Saite; Suit=Anzug; Swallow=Schwalbe,schlucken; Swing=Schaukel; Switch=Schalter; Table=Tisch,Tabelle; Tablet=Tablette;
Tail=Schwanz; Tank=Panzer; Tap=Wasserhahn; Tear=Träne,Riss; Temple=Tempel,Schläfe; Tick=Zecke,Häkchen; Tie=Krawatte,Unentschieden; Tip=Trinkgeld,Spitze; Tire=Reifen; Toast=Toast;
Torch=Fackel,Taschenlampe; Tower=Turm; Track=Gleis,Spur; Train=Zug,Schleppe; Trap=Falle; Triangle=Dreieck,Triangel; Trip=Reise,stolpern; Trunk=Rüssel,Kofferraum,Stamm; Tube=Röhre; Vault=Tresor,Gewölbe;
Vessel=Schiff,Gefäß; Virus=Virus; Watch=Armbanduhr; Wave=Welle,winken; Web=Netz; Well=Brunnen; Whip=Peitsche; Wing=Flügel; Yard=Hof
`;

const parse = (list) =>
  list.split(';').map((entry) => {
    const [word, meanings] = entry.trim().split('=');
    return { word, forbidden: [word, ...meanings.split(',')] };
  });

export const WORDS = { de: parse(GERMAN), en: parse(ENGLISH) };
