// script.js — handles map initialization, Places search, and pickup games management

let map;
let service;
let infoWindow;
let markers = [];
let searchTimeout; // Debounce timer for map movement
let selectedSport = 'basketball'; // Track selected sport filter
let skipNextSearch = false; // Flag to skip search on marker click
const DEFAULT_LOCATION = { lat: -33.8688, lng: 151.2093 }; // Sydney
const GAMES_KEY = 'pickup_games_v1'; // localStorage key
const SEARCH_DEBOUNCE_MS = 800; // Debounce map movement to avoid excessive API calls

// Load games object from localStorage
function loadGames(){
  const raw = localStorage.getItem(GAMES_KEY);
  return raw ? JSON.parse(raw) : {}; // { placeId: [game, ...] }
}

// Save games object to localStorage
function saveGames(games){
  localStorage.setItem(GAMES_KEY, JSON.stringify(games));
}

// Initialize map — called by Google Maps script callback
function initMap(){
  // Create the map centered on Sydney initially
  map = new google.maps.Map(document.getElementById('map'), {
    center: DEFAULT_LOCATION,
    zoom: 13,
    gestureHandling: 'greedy'
  });

  infoWindow = new google.maps.InfoWindow();
  service = new google.maps.places.PlacesService(map);

  // Try to get the user's location with permission
  if(navigator.geolocation){
    navigator.geolocation.getCurrentPosition(position => {
      const userLoc = { lat: position.coords.latitude, lng: position.coords.longitude };
      map.setCenter(userLoc);
      performNearbySearch(userLoc);
    }, () => {
      // If permission denied or error, fall back to central Sydney
      performNearbySearch(DEFAULT_LOCATION);
    }, { maximumAge:60000, timeout:7000 });
  } else {
    performNearbySearch(DEFAULT_LOCATION);
  }

  // Wire up recenter button
  const recenterBtn = document.getElementById('recenter');
  if(recenterBtn){
    recenterBtn.addEventListener('click', () => {
      if(navigator.geolocation){
        navigator.geolocation.getCurrentPosition(pos => map.setCenter({lat: pos.coords.latitude, lng: pos.coords.longitude}));
      }
    });
  }

  // Modal form bindings
  setupModal();

  // Add listener for map movement (pan/zoom) to auto-refresh nearby courts
  map.addListener('idle', () => {
    // Skip search if we just clicked a marker
    if(skipNextSearch) return;
    
    // Debounce to avoid excessive API calls
    clearTimeout(searchTimeout);
    searchTimeout = setTimeout(() => {
      const center = map.getCenter();
      performNearbySearch({ lat: center.lat(), lng: center.lng() });
    }, SEARCH_DEBOUNCE_MS);
  });

  // Wire up sport filter buttons
  const sportRadios = document.querySelectorAll('input[name="sport"]');
  sportRadios.forEach(radio => {
    radio.addEventListener('change', (e) => {
      selectedSport = e.target.value;
      // Re-search with new sport filter
      const center = map.getCenter();
      performNearbySearch({ lat: center.lat(), lng: center.lng() });
    });
  });
}

// Search for nearby basketball courts using Places API
function performNearbySearch(location){
  // Clear previous markers
  markers.forEach(m => m.setMap(null));
  markers = [];

  // Build keyword based on selected sport
  const sportKeywords = {
    'basketball': 'basketball court',
    'soccer': 'soccer field',
    'tennis': 'tennis court',
    'volleyball': 'volleyball court',
    'netball': 'netball court',
    'badminton': 'badminton court'
  };
  const keyword = sportKeywords[selectedSport] || 'basketball court';

  const request = {
    location,
    radius: 5000, // ~5km radius
    keyword
  };

  // Use nearbySearch to find courts
  service.nearbySearch(request, (results, status, pagination) => {
    if(status === google.maps.places.PlacesServiceStatus.OK && results){
      renderCourtsList(results);
      renderNearbyGames(results); // Show games for all nearby courts
      results.forEach(place => addMarkerForPlace(place));
    } else {
      document.getElementById('courts-list').innerText = 'No courts found nearby.';
      renderNearbyGames([]); // Clear games when no courts
    }
  });
}

// Add a marker and attach an InfoWindow with details and games
function addMarkerForPlace(place){
  const position = place.geometry && place.geometry.location ? place.geometry.location : null;
  if(!position) return;

  const marker = new google.maps.Marker({
    map,
    position,
    title: place.name
  });

  marker.addListener('click', () => {
    // Skip the next idle search when marker is clicked
    skipNextSearch = true;
    setTimeout(() => { skipNextSearch = false; }, 500);

    // Build InfoWindow content including games and actions
    const content = document.createElement('div');
    const name = document.createElement('h3'); name.textContent = place.name; content.appendChild(name);
    if(place.vicinity) { const addr = document.createElement('p'); addr.textContent = place.vicinity; content.appendChild(addr); }

    const gamesContainer = document.createElement('div');
    gamesContainer.id = 'info-games';
    content.appendChild(gamesContainer);

    const createBtn = document.createElement('button');
    createBtn.className = 'btn primary';
    createBtn.textContent = 'Create Game';
    createBtn.addEventListener('click', () => openCreateModal(place.place_id));
    content.appendChild(createBtn);

    // Render stored games for this place
    renderGamesForPlace(place.place_id, gamesContainer);

    infoWindow.setContent(content);
    infoWindow.open(map, marker);
  });

  markers.push(marker);
}

// Render the list on the sidebar (brief entries)
function renderCourtsList(places){
  const container = document.getElementById('courts-list');
  container.innerHTML = '';
  places.forEach(place => {
    const item = document.createElement('article');
    item.className = 'court-item';
    item.setAttribute('role','listitem');

    const title = document.createElement('h3'); title.textContent = place.name; item.appendChild(title);
    if(place.vicinity) { const p = document.createElement('p'); p.textContent = place.vicinity; item.appendChild(p); }

    const btn = document.createElement('button'); btn.className = 'btn'; btn.textContent = 'View';
    btn.addEventListener('click', () => {
      // Center map on this place and open its info window by simulating a click
      map.panTo(place.geometry.location);
      google.maps.event.trigger(markers.find(m => m.getTitle() === place.name), 'click');
    });
    item.appendChild(btn);

    container.appendChild(item);
  });
}

// Render nearby games from all nearby courts
function renderNearbyGames(places){
  const container = document.getElementById('nearby-games');
  container.innerHTML = '';
  
  const games = loadGames();
  const allGames = [];
  
  // Collect all games from nearby courts
  places.forEach(place => {
    const courtGames = (games[place.place_id] || []).map(game => ({
      ...game,
      courtName: place.name,
      placeId: place.place_id
    }));
    allGames.push(...courtGames);
  });
  
  // Sort by time (upcoming first)
  allGames.sort((a, b) => new Date(a.time) - new Date(b.time));
  
  if(allGames.length === 0){
    const p = document.createElement('p');
    p.textContent = 'No upcoming games yet.';
    p.style.color = 'var(--muted)';
    p.style.fontSize = '0.85rem';
    container.appendChild(p);
    return;
  }
  
  allGames.forEach(game => {
    const card = document.createElement('article');
    card.className = 'game-card';
    card.setAttribute('role','listitem');
    
    const title = document.createElement('h4');
    title.textContent = game.courtName;
    card.appendChild(title);
    
    const time = document.createElement('p');
    time.textContent = `${new Date(game.time).toLocaleString()} • ${game.skill}`;
    card.appendChild(time);
    
    const players = document.createElement('p');
    players.textContent = `${game.players.length}/${game.maxPlayers} players`;
    card.appendChild(players);
    
    // Show list of player names if any have joined
    if(game.players.length > 0){
      const playerList = document.createElement('div');
      playerList.style.fontSize = '0.75rem';
      playerList.style.color = 'var(--muted)';
      playerList.style.marginTop = '4px';
      playerList.style.paddingLeft = '4px';
      playerList.style.borderLeft = '2px solid #dbeafe';
      const playerNames = game.players.map(p => p.name).join(', ');
      playerList.textContent = `Joined: ${playerNames}`;
      card.appendChild(playerList);
    }
    
    const joinBtn = document.createElement('button');
    joinBtn.className = 'btn primary';
    joinBtn.style.fontSize = '0.8rem';
    joinBtn.style.padding = '6px 8px';
    joinBtn.textContent = 'Join Game';
    joinBtn.addEventListener('click', () => joinGame(game.placeId, game.id));
    card.appendChild(joinBtn);
    
    container.appendChild(card);
  });
}

// Render pickup games for a place into a container element
function renderGamesForPlace(placeId, container){
  const games = loadGames()[placeId] || [];
  container.innerHTML = '';
  if(games.length === 0){
    const p = document.createElement('p'); p.textContent = 'No games yet — be the first to create one.'; container.appendChild(p);
    return;
  }

  games.forEach(game => {
    const wrap = document.createElement('div'); wrap.className = 'court-item';
    const title = document.createElement('h4'); title.textContent = `${new Date(game.time).toLocaleString()} • ${game.skill}`; wrap.appendChild(title);
    const info = document.createElement('p'); info.textContent = `${game.players.length}/${game.maxPlayers} players`; wrap.appendChild(info);

    const join = document.createElement('button'); join.className = 'btn'; join.textContent = 'Join';
    join.addEventListener('click', () => joinGame(placeId, game.id));
    wrap.appendChild(join);

    container.appendChild(wrap);
  });
}

// Modal handling and create-game flow
function setupModal(){
  const modal = document.getElementById('modal');
  const close = document.getElementById('close-modal');
  const form = document.getElementById('game-form');

  close.addEventListener('click', () => closeModal());
  modal.addEventListener('click', (e) => { if(e.target === modal) closeModal(); });

  form.addEventListener('submit', (e)=>{
    e.preventDefault();
    const placeId = document.getElementById('game-place-id').value;
    const time = document.getElementById('game-time').value;
    const skill = document.getElementById('game-skill').value;
    const maxPlayers = parseInt(document.getElementById('game-max').value,10);
    // Create the game and persist
    createGame(placeId, { time, skill, maxPlayers });
    closeModal();
  });
}

function openCreateModal(placeId){
  document.getElementById('game-place-id').value = placeId;
  document.getElementById('modal').setAttribute('aria-hidden','false');
  document.getElementById('game-time').focus();
}

function closeModal(){
  document.getElementById('modal').setAttribute('aria-hidden','true');
}

// Create a new game object and store it
function createGame(placeId, {time, skill, maxPlayers}){
  const games = loadGames();
  const newGame = {
    id: 'g_' + Date.now(),
    time: new Date(time).toISOString(),
    skill,
    maxPlayers,
    players: []
  };
  if(!games[placeId]) games[placeId] = [];
  games[placeId].push(newGame);
  saveGames(games);
  // Refresh any open infoWindow content
  if(infoWindow.getMap()){
    const container = infoWindow.getContent().querySelector ? infoWindow.getContent().querySelector('#info-games') : null;
    if(container) renderGamesForPlace(placeId, container);
  }
}

// Join an existing game — prompt for a name and add to players
function joinGame(placeId, gameId){
  const name = prompt('Enter your name to join the game');
  if(!name) return alert('Joining cancelled');
  const games = loadGames();
  const list = games[placeId] || [];
  const game = list.find(g => g.id === gameId);
  if(!game) return alert('Game not found');
  if(game.players.length >= game.maxPlayers) return alert('Game is full');
  game.players.push({ name, joinedAt: new Date().toISOString() });
  saveGames(games);
  // Update UI if open
  if(infoWindow.getMap()){
    const container = infoWindow.getContent().querySelector ? infoWindow.getContent().querySelector('#info-games') : null;
    if(container) renderGamesForPlace(placeId, container);
  }
  // Refresh nearby games list in sidebar
  const center = map.getCenter();
  performNearbySearch({ lat: center.lat(), lng: center.lng() });
  alert('You joined the game — see you there!');
}

// Expose initMap for the Google Maps callback
window.initMap = initMap;
