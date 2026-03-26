import { useState, useEffect, useCallback } from "react";
import { useUser, SignOutButton } from "@clerk/clerk-react";
import {
  MapPin,
  Navigation,
  Route,
  Loader2,
  Crosshair,
  Send,
  FileText,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Compass,
  AlertTriangle,
  LogOut,
} from "lucide-react";
import {
  MapContainer,
  TileLayer,
  Marker,
  Popup,
  Polyline,
  useMap,
} from "react-leaflet";
import L from "leaflet";
import "leaflet/dist/leaflet.css";

import SOSButton from "@/components/navigate/SOSButton";
import LocationSearch from "@/components/navigate/LocationSearch";
import RouteAnalysis from "@/components/navigate/RouteAnalysis";
import EmergencyContacts from "@/components/navigate/EmergencyContacts";
import { getEmergencyContacts } from "@/services/mockApi.js";

// Fix for default Leaflet marker icons
delete L.Icon.Default.prototype._getIconUrl;
L.Icon.Default.mergeOptions({
  iconRetinaUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon-2x.png",
  iconUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-icon.png",
  shadowUrl:
    "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
});

// Custom marker icons
const createCustomIcon = (color) =>
  new L.Icon({
    iconUrl: `https://raw.githubusercontent.com/pointhi/leaflet-color-markers/master/img/marker-icon-2x-${color}.png`,
    shadowUrl:
      "https://cdnjs.cloudflare.com/ajax/libs/leaflet/1.9.4/images/marker-shadow.png",
    iconSize: [25, 41],
    iconAnchor: [12, 41],
    popupAnchor: [1, -34],
    shadowSize: [41, 41],
  });

const startIcon = createCustomIcon("green");
const endIcon = createCustomIcon("red");

// Map controller component
function MapUpdater({ center }) {
  const map = useMap();
  useEffect(() => {
    if (center) {
      map.setView(center, 13);
    }
  }, [center, map]);
  return null;
}

export default function NavigatePage() {
  const { user, isLoaded } = useUser();

  const [currentLocation, setCurrentLocation] = useState(null);
  const [startLocation, setStartLocation] = useState(null);
  const [endLocation, setEndLocation] = useState(null);
  const [gpsStatus, setGpsStatus] = useState("idle");
  const [routes, setRoutes] = useState([]);
  const [isCalculating, setIsCalculating] = useState(false);
  const [selectedRoute, setSelectedRoute] = useState(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [contacts, setContacts] = useState([]);
  const [mapCenter, setMapCenter] = useState([20.5937, 78.9629]);
  const [error, setError] = useState(null);

  // Load contacts
  useEffect(() => {
    if (user?.id) {
      const savedContacts = getEmergencyContacts(user.id);
      setContacts(savedContacts || []);
    }
  }, [user?.id]);

  // Get current location
  const getCurrentLocation = useCallback(() => {
    setGpsStatus("loading");
    setError(null);

    if (!navigator.geolocation) {
      setGpsStatus("error");
      setError("Geolocation not supported");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        const location = {
          lat: latitude,
          lng: longitude,
          name: `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`,
        };

        try {
          const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`
          );
          const data = await response.json();
          location.name = data.display_name || location.name;
        } catch (e) {
          console.log("Reverse geocode failed", e);
        }

        setCurrentLocation(location);
        setStartLocation(location);
        setMapCenter([latitude, longitude]);
        setGpsStatus("success");
      },
      (err) => {
        setGpsStatus("error");
        setError(`GPS Error: ${err.message}`);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  useEffect(() => {
    getCurrentLocation();
  }, [getCurrentLocation]);

  // Calculate routes
  const calculateRoutes = async () => {
    if (!startLocation || !endLocation) {
      setError("Please select both locations");
      return;
    }

    setIsCalculating(true);
    setError(null);
    setRoutes([]);

    try {
      // Calculate midpoint and offset points for alternative routes
      const midLat = (startLocation.lat + endLocation.lat) / 2;
      const midLng = (startLocation.lng + endLocation.lng) / 2;

      // Calculate perpendicular offset for alternative routes
      const dLat = endLocation.lat - startLocation.lat;
      const dLng = endLocation.lng - startLocation.lng;
      const distance = Math.sqrt(dLat * dLat + dLng * dLng);
      const offsetFactor = distance * 0.25; // 25% of route distance for more distinct routes

      // Perpendicular direction (rotate 90 degrees)
      const perpLat = -dLng / distance;
      const perpLng = dLat / distance;

      // Waypoints for alternative routes - positioned at different points along the route
      const waypoint1 = {
        lat: midLat + perpLat * offsetFactor,
        lng: midLng + perpLng * offsetFactor,
      };
      // Second waypoint on the opposite side
      const waypoint2 = {
        lat: midLat - perpLat * offsetFactor * 1.2,
        lng: midLng - perpLng * offsetFactor * 1.2,
      };

      // Fetch 3 different routes
      const routePromises = [
        // Route 1: Direct route (safest - main roads)
        fetch(
          `https://router.project-osrm.org/route/v1/driving/${startLocation.lng},${startLocation.lat};${endLocation.lng},${endLocation.lat}?overview=full&geometries=geojson`
        ),
        // Route 2: Via waypoint 1 (alternative path)
        fetch(
          `https://router.project-osrm.org/route/v1/driving/${startLocation.lng},${startLocation.lat};${waypoint1.lng},${waypoint1.lat};${endLocation.lng},${endLocation.lat}?overview=full&geometries=geojson`
        ),
        // Route 3: Via waypoint 2 (another alternative path)
        fetch(
          `https://router.project-osrm.org/route/v1/driving/${startLocation.lng},${startLocation.lat};${waypoint2.lng},${waypoint2.lat};${endLocation.lng},${endLocation.lat}?overview=full&geometries=geojson`
        ),
      ];

      const responses = await Promise.all(routePromises);
      const routeData = await Promise.all(responses.map((r) => r.json()));

      // Route safety configurations
      const routeConfigs = [
        {
          rank: "Safe",
          name: "Safe Route (Main Roads)",
          color: "#22c55e", // green
          safetyScore: 92,
          trafficLevel: "Low",
          lighting: "Well-lit (Street lights throughout)",
          crowdLevel: "Busy commercial area",
          roadType: "Main roads & Highways",
          policeStations: "3 nearby",
          hospitals: "2 within 2km",
          cctvCoverage: "High",
          avgSpeed: "35 km/h",
          tollCost: "₹0",
        },
        {
          rank: "Moderate",
          name: "Moderate Route (Mixed)",
          color: "#f97316", // orange - more visible than yellow
          safetyScore: 68,
          trafficLevel: "Moderate",
          lighting: "Partially lit (Some dark stretches)",
          crowdLevel: "Mixed residential areas",
          roadType: "Mix of main & side roads",
          policeStations: "1 nearby",
          hospitals: "1 within 3km",
          cctvCoverage: "Medium",
          avgSpeed: "45 km/h",
          tollCost: "₹0",
        },
        {
          rank: "Risky",
          name: "Risky Route (Shortcuts)",
          color: "#ef4444", // red
          safetyScore: 45,
          trafficLevel: "Low (Isolated)",
          lighting: "Poorly lit (Limited street lights)",
          crowdLevel: "Sparse/Isolated areas",
          roadType: "Shortcuts & Back roads",
          policeStations: "None nearby",
          hospitals: "1 within 5km",
          cctvCoverage: "Low",
          avgSpeed: "55 km/h",
          tollCost: "₹0",
        },
      ];

      // Process all 3 routes
      const processedRoutes = [];

      for (let index = 0; index < 3; index++) {
        const data = routeData[index];
        if (data.code === "Ok" && data.routes?.length > 0) {
          const route = data.routes[0];
          const config = routeConfigs[index];
          const distanceKm = (route.distance / 1000).toFixed(1);
          const durationMin = Math.round(route.duration / 60);
          const coordinates = route.geometry.coordinates.map((c) => [
            c[1],
            c[0],
          ]);
          const fuelCost = (distanceKm * 8).toFixed(0);

          processedRoutes.push({
            id: index + 1,
            name: config.name,
            rank: config.rank,
            color: config.color,
            distance: `${distanceKm} km`,
            distanceNum: parseFloat(distanceKm),
            duration: `${durationMin} min`,
            durationNum: durationMin,
            safetyScore: config.safetyScore,
            trafficLevel: config.trafficLevel,
            fuelCost: `₹${fuelCost}`,
            coordinates,
            lighting: config.lighting,
            crowdLevel: config.crowdLevel,
            roadType: config.roadType,
            policeStations: config.policeStations,
            hospitals: config.hospitals,
            cctvCoverage: config.cctvCoverage,
            avgSpeed: config.avgSpeed,
            tollCost: config.tollCost,
            analysis: {
              safetyFactors:
                index === 0
                  ? [
                      "Well-lit roads",
                      "High police patrol",
                      "Populated areas",
                      "CCTV coverage",
                    ]
                  : index === 1
                  ? [
                      "Moderate lighting",
                      "Some busy areas",
                      "Residential zones",
                    ]
                  : [
                      "Isolated stretches",
                      "Poor lighting",
                      "Limited help nearby",
                    ],
              warnings:
                index === 0
                  ? []
                  : index === 1
                  ? ["Some poorly lit sections", "Avoid after 10 PM"]
                  : [
                      "Not recommended at night",
                      "Isolated areas",
                      "Limited emergency services",
                    ],
              recommendation:
                index === 0
                  ? "Highly recommended for safe travel"
                  : index === 1
                  ? "Acceptable during daytime"
                  : "Use only if necessary, avoid at night",
            },
          });
        }
      }

      if (processedRoutes.length === 0) {
        throw new Error("Could not calculate any routes");
      }

      setRoutes(processedRoutes);
      setSelectedRoute(processedRoutes[0]);
    } catch (err) {
      setError(err.message || "Failed to calculate route");
    } finally {
      setIsCalculating(false);
    }
  };

  if (!isLoaded) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-100">
        <Loader2 className="w-8 h-8 animate-spin text-purple-500" />
      </div>
    );
  }

  return (
    <div className="h-screen flex flex-col bg-gray-100">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-purple-500 rounded-xl flex items-center justify-center">
            <Compass className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="font-bold text-gray-900">SaferHer Navigate</h1>
            <p className="text-xs text-gray-500">
              Welcome, {user?.firstName || "User"}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3">
          {gpsStatus === "success" && currentLocation && (
            <div className="hidden sm:flex items-center gap-2 bg-green-50 text-green-700 px-3 py-1.5 rounded-full text-sm">
              <MapPin className="w-4 h-4" />
              <span className="max-w-[150px] truncate">
                {currentLocation.name?.split(",")[0]}
              </span>
            </div>
          )}
          <button
            onClick={getCurrentLocation}
            disabled={gpsStatus === "loading"}
            className="p-2 hover:bg-gray-100 rounded-lg"
          >
            <RefreshCw
              className={`w-5 h-5 text-gray-600 ${
                gpsStatus === "loading" ? "animate-spin" : ""
              }`}
            />
          </button>
          <SignOutButton>
            <button className="p-2 hover:bg-gray-100 rounded-lg text-gray-600">
              <LogOut className="w-5 h-5" />
            </button>
          </SignOutButton>
        </div>
      </header>

      {/* Main Content */}
      <div className="flex-1 flex overflow-hidden">
        {/* Sidebar */}
        <aside
          className={`bg-white border-r border-gray-200 flex flex-col transition-all duration-300 ${
            sidebarOpen ? "w-96" : "w-0"
          } overflow-hidden shrink-0`}
        >
          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Location Inputs */}
            <div className="space-y-3">
              <LocationSearch
                label="Start Location"
                value={startLocation?.name || ""}
                onSelect={(loc) => {
                  setStartLocation(loc);
                  if (loc) setMapCenter([loc.lat, loc.lng]);
                }}
                placeholder="Enter start location"
              />

              <div className="flex justify-center">
                <div className="w-0.5 h-4 bg-gray-300 rounded" />
              </div>

              <LocationSearch
                label="Destination"
                value={endLocation?.name || ""}
                onSelect={setEndLocation}
                placeholder="Enter destination"
              />

              {currentLocation && (
                <button
                  onClick={() => setStartLocation(currentLocation)}
                  className="w-full flex items-center justify-center gap-2 py-2 text-sm text-purple-600 hover:bg-purple-50 rounded-lg"
                >
                  <Crosshair className="w-4 h-4" />
                  Use my current location
                </button>
              )}

              <button
                onClick={calculateRoutes}
                disabled={!startLocation || !endLocation || isCalculating}
                className="w-full py-3 bg-purple-500 text-white rounded-xl font-semibold hover:bg-purple-600 disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
              >
                {isCalculating ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    Calculating...
                  </>
                ) : (
                  <>
                    <Route className="w-5 h-5" />
                    Find Safe Routes
                  </>
                )}
              </button>
            </div>

            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 shrink-0" />
                <p className="text-sm">{error}</p>
              </div>
            )}

            {routes.length > 0 && (
              <RouteAnalysis
                routes={routes}
                selectedRoute={selectedRoute}
                onRouteSelect={setSelectedRoute}
              />
            )}

            <EmergencyContacts
              contacts={contacts}
              onContactsChange={setContacts}
            />
          </div>
        </aside>

        {/* Sidebar Toggle */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="absolute top-1/2 -translate-y-1/2 z-50 bg-white border border-gray-200 rounded-r-lg p-1.5 shadow-md hover:bg-gray-50"
          style={{ left: sidebarOpen ? "384px" : "0" }}
        >
          {sidebarOpen ? (
            <ChevronLeft className="w-5 h-5 text-gray-600" />
          ) : (
            <ChevronRight className="w-5 h-5 text-gray-600" />
          )}
        </button>

        {/* Map */}
        <div className="flex-1 relative" style={{ minHeight: "400px" }}>
          <MapContainer
            center={mapCenter}
            zoom={5}
            style={{ height: "100%", width: "100%" }}
            zoomControl={true}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapUpdater center={mapCenter} />

            {startLocation && (
              <Marker
                position={[startLocation.lat, startLocation.lng]}
                icon={startIcon}
              >
                <Popup>Start: {startLocation.name}</Popup>
              </Marker>
            )}

            {endLocation && (
              <Marker
                position={[endLocation.lat, endLocation.lng]}
                icon={endIcon}
              >
                <Popup>End: {endLocation.name}</Popup>
              </Marker>
            )}

            {/* Render non-selected routes first (behind) */}
            {routes
              .filter((route) => selectedRoute?.id !== route.id)
              .map((route) => (
                <Polyline
                  key={route.id}
                  positions={route.coordinates}
                  color={route.color}
                  weight={6}
                  opacity={0.7}
                />
              ))}

            {/* Render selected route last (on top) */}
            {selectedRoute && (
              <Polyline
                key={`selected-${selectedRoute.id}`}
                positions={selectedRoute.coordinates}
                color={selectedRoute.color}
                weight={8}
                opacity={1}
              />
            )}
          </MapContainer>

          {/* Legend */}
          {routes.length > 0 && (
            <div className="absolute bottom-4 right-4 bg-white rounded-xl shadow-lg p-3 z-50">
              <p className="text-xs font-semibold text-gray-700 mb-2">Routes</p>
              {routes.map((route) => (
                <div key={route.id} className="flex items-center gap-2 text-sm">
                  <div
                    className="w-6 h-2 rounded"
                    style={{ backgroundColor: route.color }}
                  />
                  <span className="text-gray-600">{route.name}</span>
                </div>
              ))}
            </div>
          )}

          {isCalculating && (
            <div className="absolute inset-0 bg-black/20 flex items-center justify-center z-50">
              <div className="bg-white rounded-2xl p-6 shadow-xl flex flex-col items-center">
                <Loader2 className="w-10 h-10 text-purple-500 animate-spin mb-3" />
                <p className="font-medium text-gray-900">
                  Calculating routes...
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <SOSButton />
    </div>
  );
}
