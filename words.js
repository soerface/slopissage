// Each entry: German word = English word[,more English words that would give it away].
// The first English word is what an English board shows. All of them are forbidden in prompts.
const LIST = `
Apfel=apple; Banane=banana; Käse=cheese; Brot=bread; Pizza=pizza; Honig=honey; Ei=egg; Kuchen=cake; Salz=salt; Zwiebel=onion;
Karotte=carrot; Tomate=tomato; Zitrone=lemon; Kartoffel=potato; Pilz=mushroom; Schokolade=chocolate; Wurst=sausage; Suppe=soup; Kaffee=coffee; Tee=tea;
Bier=beer; Wein=wine; Milch=milk; Eis=ice; Nuss=nut; Kirsche=cherry; Ananas=pineapple; Nudel=noodle,pasta; Popcorn=popcorn; Pfeffer=pepper;
Hund=dog,puppy; Katze=cat,kitten; Maus=mouse,mice; Pferd=horse; Kuh=cow; Schwein=pig; Schaf=sheep; Ziege=goat; Huhn=chicken; Ente=duck;
Löwe=lion; Tiger=tiger; Bär=bear; Wolf=wolf,wolves; Fuchs=fox; Hase=rabbit,bunny; Igel=hedgehog; Elefant=elephant; Giraffe=giraffe; Affe=monkey,ape;
Krokodil=crocodile; Schlange=snake; Frosch=frog; Schildkröte=turtle,tortoise; Hai=shark; Wal=whale; Krake=octopus; Krebs=crab; Biene=bee; Spinne=spider;
Ameise=ant; Schnecke=snail; Schmetterling=butterfly; Adler=eagle; Eule=owl; Pinguin=penguin; Flamingo=flamingo; Kamel=camel; Einhorn=unicorn; Drache=dragon;
Dinosaurier=dinosaur; Taube=pigeon,dove; Baum=tree; Blume=flower; Rose=rose; Kaktus=cactus,cacti; Wald=forest,woods; Berg=mountain; Fluss=river; Meer=sea,ocean;
Strand=beach; Insel=island; Wüste=desert; Vulkan=volcano; Höhle=cave; Wasserfall=waterfall; Sonne=sun; Mond=moon; Stern=star; Planet=planet;
Wolke=cloud; Regen=rain; Schnee=snow; Blitz=lightning; Sturm=storm; Regenbogen=rainbow; Feuer=fire; Nebel=fog,mist; Stein=stone,rock; Diamant=diamond;
Haus=house,home; Burg=castle; Turm=tower; Brücke=bridge; Kirche=church; Schule=school; Krankenhaus=hospital; Gefängnis=prison,jail; Museum=museum; Theater=theater,theatre;
Kino=cinema; Restaurant=restaurant; Fabrik=factory; Bahnhof=station; Hafen=harbor,harbour; Bauernhof=farm; Pyramide=pyramid; Zelt=tent; Leuchtturm=lighthouse; Zirkus=circus;
Tür=door; Fenster=window; Dach=roof; Treppe=stairs,staircase; Bett=bed; Stuhl=chair; Tisch=table; Sofa=sofa,couch; Lampe=lamp; Spiegel=mirror;
Badewanne=bathtub,bath; Toilette=toilet; Kühlschrank=fridge,refrigerator; Ofen=oven,stove; Teppich=carpet,rug; Kerze=candle; Uhr=clock,watch; Schlüssel=key; Schloss=lock,castle; Koffer=suitcase;
Auto=car; Bus=bus; Zug=train; Fahrrad=bicycle,bike; Motorrad=motorcycle,motorbike; Flugzeug=airplane,plane; Hubschrauber=helicopter; Rakete=rocket; Schiff=ship; Boot=boat;
Traktor=tractor; Panzer=tank; Ballon=balloon; Anker=anchor; Rad=wheel; Ampel=traffic light; Straße=street,road; Tunnel=tunnel; Kran=crane; Bagger=excavator,digger;
Hammer=hammer; Säge=saw; Schere=scissors; Messer=knife,knives; Gabel=fork; Löffel=spoon; Teller=plate; Flasche=bottle; Tasse=cup,mug; Topf=pot;
Besen=broom; Eimer=bucket; Leiter=ladder; Nagel=nail; Seil=rope; Kette=chain; Netz=net,web; Schaufel=shovel; Axt=axe; Schwert=sword;
Kanone=cannon; Bombe=bomb; Schild=shield,sign; Helm=helmet; Krone=crown; Ring=ring; Hut=hat; Schuh=shoe; Socke=sock; Hose=trousers,pants;
Kleid=dress; Krawatte=tie; Brille=glasses,spectacles; Handschuh=glove; Regenschirm=umbrella; Knopf=button; Maske=mask; Perücke=wig; Rucksack=backpack; Tasche=bag,handbag;
Telefon=telephone,phone; Computer=computer,laptop; Fernseher=television,tv; Radio=radio; Kamera=camera; Roboter=robot; Batterie=battery; Satellit=satellite; Mikroskop=microscope; Magnet=magnet;
Buch=book; Zeitung=newspaper; Brief=letter; Stift=pen,pencil; Pinsel=brush,paintbrush; Karte=map,card; Geld=money,cash; Münze=coin; Schatz=treasure; Geschenk=gift,present;
Ball=ball; Puppe=doll; Würfel=dice,cube; Schach=chess; Drachen=kite; Schaukel=swing; Gitarre=guitar; Klavier=piano; Trommel=drum; Trompete=trumpet;
Geige=violin,fiddle; Glocke=bell; Pfeife=whistle,pipe; Pokal=trophy; Angel=fishing rod; Ski=ski; Boxer=boxer; Tor=goal,gate; Pool=pool; Sauna=sauna;
Auge=eye; Ohr=ear; Nase=nose; Mund=mouth; Zahn=tooth,teeth; Zunge=tongue; Bart=beard,moustache; Haar=hair; Hand=hand; Finger=finger;
Fuß=foot,feet; Knochen=bone; Herz=heart; Gehirn=brain; Skelett=skeleton; Baby=baby; König=king; Königin=queen; Ritter=knight; Prinzessin=princess;
Pirat=pirate; Cowboy=cowboy; Ninja=ninja; Zauberer=wizard,magician; Hexe=witch; Clown=clown; Arzt=doctor; Polizist=policeman,police,cop; Koch=cook,chef; Bauer=farmer;
Soldat=soldier; Astronaut=astronaut; Richter=judge; Dieb=thief,burglar; Engel=angel; Teufel=devil; Geist=ghost; Zombie=zombie; Vampir=vampire; Riese=giant;
Zwerg=dwarf,gnome; Meerjungfrau=mermaid; Alien=alien; Mumie=mummy; Hochzeit=wedding; Party=party; Weihnachten=christmas; Geburtstag=birthday; Friedhof=cemetery,graveyard; Traum=dream
`;

export const WORDS = LIST.split(';')
  .map((entry) => entry.trim())
  .filter(Boolean)
  .map((entry) => {
    const [de, en] = entry.split('=');
    const english = en.split(',');
    return { de, en: english[0][0].toUpperCase() + english[0].slice(1), forbidden: [de, ...english] };
  });
