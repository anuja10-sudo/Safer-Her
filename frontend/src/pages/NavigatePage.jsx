/* eslint-disable no-unused-vars */
import { useState, useEffect, useRef, useCallback } from "react";
import { useUser } from "@clerk/clerk-react";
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
import { jsPDF } from "jspdf";
import emailjs from "@emailjs/browser";

import SOSButton from "@/components/navigate/SOSButton";
import LocationSearch from "@/components/navigate/LocationSearch";
import RouteAnalysis from "@/components/navigate/RouteAnalysis";
import EmergencyContacts from "@/components/navigate/EmergencyContacts";
import { getEmergencyContacts } from "@/services/mockApi.js";
/* eslint-enable no-unused-vars */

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

// Map controller component for dynamic updates
/* eslint-disable-next-line no-unused-vars */
function MapController({ center, zoom }) {
  const map = useMap();
  useEffect(() => {
    if (center) {
      map.setView(center, zoom || map.getZoom());
    }
  }, [center, zoom, map]);
  return null;
}

// Fit bounds component
/* eslint-disable-next-line no-unused-vars */
function FitBounds({ bounds }) {
  const map = useMap();
  useEffect(() => {
    if (bounds && bounds.length > 0) {
      map.fitBounds(bounds, { padding: [50, 50] });
    }
  }, [bounds, map]);
  return null;
}

export default function NavigatePage() {
  const { user } = useUser();

  // Location states
  const [currentLocation, setCurrentLocation] = useState(null);
  const [startLocation, setStartLocation] = useState(null);
  const [endLocation, setEndLocation] = useState(null);
  const [gpsStatus, setGpsStatus] = useState("idle"); // idle, loading, success, error

  // Route states
  const [routes, setRoutes] = useState([]);
  const [isCalculating, setIsCalculating] = useState(false);
  const [selectedRoute, setSelectedRoute] = useState(null);

  // UI states
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [contacts, setContacts] = useState([]);
  const [mapCenter, setMapCenter] = useState([20.5937, 78.9629]); // India center
  const [mapZoom, setMapZoom] = useState(5);
  const [bounds, setBounds] = useState(null);
  const [error, setError] = useState(null);

  // Load contacts on mount
  useEffect(() => {
    if (user?.id) {
      const savedContacts = getEmergencyContacts(user.id);
      setContacts(savedContacts || []);
    }
  }, [user?.id]);

  // Get current GPS location
  const getCurrentLocation = useCallback(() => {
    setGpsStatus("loading");
    setError(null);

    if (!navigator.geolocation) {
      setGpsStatus("error");
      setError("Geolocation is not supported by your browser");
      return;
    }

    navigator.geolocation.getCurrentPosition(
      async (position) => {
        const { latitude, longitude } = position.coords;
        const location = { lat: latitude, lng: longitude };

        // Reverse geocode to get address
        try {
          const response = await fetch(
            `https://nominatim.openstreetmap.org/reverse?format=json&lat=${latitude}&lon=${longitude}`
          );
          const data = await response.json();
          location.name =
            data.display_name ||
            `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
        } catch {
          location.name = `${latitude.toFixed(4)}, ${longitude.toFixed(4)}`;
        }

        setCurrentLocation(location);
        setStartLocation(location);
        setMapCenter([latitude, longitude]);
        setMapZoom(15);
        setGpsStatus("success");
      },
      (err) => {
        setGpsStatus("error");
        setError(`GPS Error: ${err.message}`);
      },
      { enableHighAccuracy: true, timeout: 10000 }
    );
  }, []);

  // Auto-locate on mount
  useEffect(() => {
    getCurrentLocation();
  }, [getCurrentLocation]);

  // Calculate safety score (simulated)
  const calculateSafetyScore = (route, isAlternative) => {
    const baseScore = isAlternative ? 85 : 72;
    const variation = Math.floor(Math.random() * 10) - 5;
    return Math.min(100, Math.max(50, baseScore + variation));
  };

  // Calculate routes using OSRM
  const calculateRoutes = async () => {
    if (!startLocation || !endLocation) {
      setError("Please select both start and end locations");
      return;
    }

    setIsCalculating(true);
    setError(null);
    setRoutes([]);

    try {
      // Get main route
      const mainResponse = await fetch(
        `https://router.project-osrm.org/route/v1/driving/${startLocation.lng},${startLocation.lat};${endLocation.lng},${endLocation.lat}?overview=full&geometries=geojson&alternatives=true`
      );
      const mainData = await mainResponse.json();

      if (mainData.code !== "Ok" || !mainData.routes?.length) {
        throw new Error("Could not calculate route");
      }

      const processedRoutes = mainData.routes
        .slice(0, 2)
        .map((route, index) => {
          const isAlternative = index === 1;
          const distance = (route.distance / 1000).toFixed(1);
          const duration = Math.round(route.duration / 60);
          const safetyScore = calculateSafetyScore(route, isAlternative);

          // Calculate fuel cost (approx)
          const fuelCost = (distance * 0.08 * 100).toFixed(0); // Rs 8 per km approx

          // Decode coordinates
          const coordinates = route.geometry.coordinates.map((coord) => [
            coord[1],
            coord[0],
          ]);

          return {
            id: index + 1,
            name: isAlternative ? "Safer Route" : "Fastest Route",
            color: isAlternative ? "#22c55e" : "#eab308",
            distance: `${distance} km`,
            duration: `${duration} min`,
            safetyScore,
            trafficLevel: isAlternative ? "Low" : "Moderate",
            fuelCost: `₹${fuelCost}`,
            coordinates,
            isSafer: isAlternative,
            lighting: isAlternative ? "Well-lit" : "Partially lit",
            crowdLevel: isAlternative ? "Busy area" : "Mixed areas",
          };
        });

      setRoutes(processedRoutes);
      setSelectedRoute(processedRoutes[0]);

      // Fit map to route bounds
      const allCoords = processedRoutes.flatMap((r) => r.coordinates);
      setBounds(allCoords);
    } catch (err) {
      setError(err.message || "Failed to calculate route");
    } finally {
      setIsCalculating(false);
    }
  };

  // Generate PDF report
  const generatePDF = () => {
    if (!selectedRoute) return;

    const doc = new jsPDF();
    const purple = [139, 92, 246];

    // Header
    doc.setFillColor(...purple);
    doc.rect(0, 0, 210, 40, "F");
    doc.setTextColor(255, 255, 255);
    doc.setFontSize(24);
    doc.text("SaferHer", 105, 18, { align: "center" });
    doc.setFontSize(12);
    doc.text("Route Safety Report", 105, 28, { align: "center" });

    // Content
    doc.setTextColor(0, 0, 0);
    doc.setFontSize(14);

    let y = 55;

    doc.text("Route Details", 20, y);
    y += 10;

    doc.setFontSize(11);
    doc.text(`From: ${startLocation?.name || "Current Location"}`, 20, y);
    y += 8;
    doc.text(`To: ${endLocation?.name || "Destination"}`, 20, y);
    y += 15;

    doc.text(`Route: ${selectedRoute.name}`, 20, y);
    y += 8;
    doc.text(`Distance: ${selectedRoute.distance}`, 20, y);
    y += 8;
    doc.text(`Duration: ${selectedRoute.duration}`, 20, y);
    y += 8;
    doc.text(`Safety Score: ${selectedRoute.safetyScore}/100`, 20, y);
    y += 8;
    doc.text(`Estimated Fuel Cost: ${selectedRoute.fuelCost}`, 20, y);
    y += 15;

    doc.setFontSize(12);
    doc.text("Safety Analysis", 20, y);
    y += 8;
    doc.setFontSize(11);
    doc.text(`Traffic Level: ${selectedRoute.trafficLevel}`, 20, y);
    y += 8;
    doc.text(`Lighting: ${selectedRoute.lighting}`, 20, y);
    y += 8;
    doc.text(`Crowd Level: ${selectedRoute.crowdLevel}`, 20, y);
    y += 20;

    // Emergency contacts
    if (contacts.length > 0) {
      doc.setFontSize(12);
      doc.text("Emergency Contacts", 20, y);
      y += 8;
      doc.setFontSize(11);
      contacts.forEach((contact) => {
        doc.text(
          `${contact.name}: ${contact.phone} (${contact.relationship})`,
          20,
          y
        );
        y += 7;
      });
    }

    // Footer
    doc.setFontSize(9);
    doc.setTextColor(128, 128, 128);
    doc.text(`Generated on ${new Date().toLocaleString()}`, 105, 280, {
      align: "center",
    });
    doc.text("SaferHer - Your Safety, Our Priority", 105, 287, {
      align: "center",
    });

    doc.save("SaferHer_Route_Report.pdf");
  };

  // Share via email
  const shareViaEmail = () => {
    if (!selectedRoute) return;

    // You would configure EmailJS with your actual service
    const templateParams = {
      to_email: user?.primaryEmailAddress?.emailAddress,
      from_name: "SaferHer",
      route_name: selectedRoute.name,
      start: startLocation?.name,
      end: endLocation?.name,
      distance: selectedRoute.distance,
      duration: selectedRoute.duration,
      safety_score: selectedRoute.safetyScore,
    };

    // For demo, just alert
    alert(`Route details would be sent to ${templateParams.to_email}`);
  };

  return (
    <div className="min-h-screen bg-gray-100 flex flex-col">
      {/* Header */}
      <header className="bg-white border-b border-gray-200 px-4 py-3 flex items-center justify-between shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 bg-linear-to-br from-purple-500 to-pink-500 rounded-xl flex items-center justify-center">
            <Compass className="w-6 h-6 text-white" />
          </div>
          <div>
            <h1 className="font-bold text-gray-900">SaferHer Navigate</h1>
            <p className="text-xs text-gray-500">
              Safe routes for your journey
            </p>
          </div>
        </div>

        {/* GPS Status */}
        <div className="flex items-center gap-3">
          {gpsStatus === "success" && currentLocation && (
            <div className="hidden sm:flex items-center gap-2 bg-green-50 text-green-700 px-3 py-1.5 rounded-full text-sm">
              <MapPin className="w-4 h-4" />
              <span className="max-w-[200px] truncate">
                {currentLocation.name?.split(",")[0]}
              </span>
            </div>
          )}
          <button
            onClick={getCurrentLocation}
            disabled={gpsStatus === "loading"}
            className="p-2 hover:bg-gray-100 rounded-lg transition-colors"
            title="Refresh location"
          >
            <RefreshCw
              className={`w-5 h-5 text-gray-600 ${
                gpsStatus === "loading" ? "animate-spin" : ""
              }`}
            />
          </button>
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
                icon={<Navigation className="w-4 h-4 text-green-500" />}
                value={startLocation?.name || ""}
                onSelect={(location) => {
                  setStartLocation(location);
                  setMapCenter([location.lat, location.lng]);
                  setMapZoom(14);
                }}
                placeholder="Enter start location"
              />

              <div className="flex justify-center">
                <div className="w-0.5 h-4 bg-gray-300 rounded" />
              </div>

              <LocationSearch
                label="Destination"
                icon={<MapPin className="w-4 h-4 text-red-500" />}
                value={endLocation?.name || ""}
                onSelect={(location) => {
                  setEndLocation(location);
                }}
                placeholder="Enter destination"
              />

              {/* Use Current Location */}
              {currentLocation &&
                !startLocation?.name?.includes(
                  currentLocation.name?.split(",")[0] || ""
                ) && (
                  <button
                    onClick={() => setStartLocation(currentLocation)}
                    className="w-full flex items-center justify-center gap-2 py-2 text-sm text-purple-600 hover:bg-purple-50 rounded-lg transition-colors"
                  >
                    <Crosshair className="w-4 h-4" />
                    Use my current location
                  </button>
                )}

              {/* Calculate Route Button */}
              <button
                onClick={calculateRoutes}
                disabled={!startLocation || !endLocation || isCalculating}
                className="w-full py-3 bg-linear-to-r from-purple-500 to-pink-500 text-white rounded-xl font-semibold hover:from-purple-600 hover:to-pink-600 transition-all disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-2"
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

            {/* Error Display */}
            {error && (
              <div className="bg-red-50 border border-red-200 text-red-700 px-4 py-3 rounded-xl flex items-start gap-2">
                <AlertTriangle className="w-5 h-5 shrink-0 mt-0.5" />
                <p className="text-sm">{error}</p>
              </div>
            )}

            {/* Route Analysis */}
            {routes.length > 0 && (
              <RouteAnalysis
                routes={routes}
                selectedRoute={selectedRoute}
                onRouteSelect={setSelectedRoute}
              />
            )}

            {/* Action Buttons */}
            {selectedRoute && (
              <div className="flex gap-2">
                <button
                  onClick={generatePDF}
                  className="flex-1 py-2.5 bg-purple-100 text-purple-700 rounded-xl font-medium hover:bg-purple-200 transition-colors flex items-center justify-center gap-2"
                >
                  <FileText className="w-4 h-4" />
                  Download PDF
                </button>
                <button
                  onClick={shareViaEmail}
                  className="flex-1 py-2.5 bg-pink-100 text-pink-700 rounded-xl font-medium hover:bg-pink-200 transition-colors flex items-center justify-center gap-2"
                >
                  <Send className="w-4 h-4" />
                  Share Route
                </button>
              </div>
            )}

            {/* Emergency Contacts */}
            <EmergencyContacts
              contacts={contacts}
              onContactsChange={setContacts}
            />
          </div>
        </aside>

        {/* Sidebar Toggle */}
        <button
          onClick={() => setSidebarOpen(!sidebarOpen)}
          className="absolute left-0 top-1/2 -translate-y-1/2 z-1000 bg-white border border-gray-200 rounded-r-lg p-1.5 shadow-md hover:bg-gray-50 transition-all"
          style={{ left: sidebarOpen ? "384px" : "0" }}
        >
          {sidebarOpen ? (
            <ChevronLeft className="w-5 h-5 text-gray-600" />
          ) : (
            <ChevronRight className="w-5 h-5 text-gray-600" />
          )}
        </button>

        {/* Map Container */}
        <div className="flex-1 relative">
          <MapContainer
            center={mapCenter}
            zoom={mapZoom}
            className="h-full w-full"
            zoomControl={false}
          >
            <TileLayer
              attribution='&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>'
              url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png"
            />

            <MapController center={mapCenter} zoom={mapZoom} />
            {bounds && <FitBounds bounds={bounds} />}

            {/* Start Marker */}
            {startLocation && (
              <Marker
                position={[startLocation.lat, startLocation.lng]}
                icon={startIcon}
              >
                <Popup>
                  <strong>Start:</strong>
                  <br />
                  {startLocation.name}
                </Popup>
              </Marker>
            )}

            {/* End Marker */}
            {endLocation && (
              <Marker
                position={[endLocation.lat, endLocation.lng]}
                icon={endIcon}
              >
                <Popup>
                  <strong>Destination:</strong>
                  <br />
                  {endLocation.name}
                </Popup>
              </Marker>
            )}

            {/* Route Lines */}
            {routes.map((route) => (
              <Polyline
                key={route.id}
                positions={route.coordinates}
                color={route.color}
                weight={selectedRoute?.id === route.id ? 6 : 4}
                opacity={selectedRoute?.id === route.id ? 1 : 0.5}
              />
            ))}
          </MapContainer>

          {/* Map Legend */}
          {routes.length > 0 && (
            <div className="absolute bottom-4 right-4 bg-white/95 backdrop-blur-sm rounded-xl shadow-lg p-3 z-1000">
              <p className="text-xs font-semibold text-gray-700 mb-2">
                Route Legend
              </p>
              <div className="space-y-1">
                {routes.map((route) => (
                  <div
                    key={route.id}
                    className="flex items-center gap-2 text-sm"
                  >
                    <div
                      className="w-4 h-1 rounded"
                      style={{ backgroundColor: route.color }}
                    />
                    <span className="text-gray-600">{route.name}</span>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* Loading Overlay */}
          {isCalculating && (
            <div className="absolute inset-0 bg-black/20 backdrop-blur-sm flex items-center justify-center z-1000">
              <div className="bg-white rounded-2xl p-6 shadow-xl flex flex-col items-center">
                <Loader2 className="w-10 h-10 text-purple-500 animate-spin mb-3" />
                <p className="font-medium text-gray-900">
                  Calculating routes...
                </p>
                <p className="text-sm text-gray-500">
                  Finding the safest path for you
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* SOS Button */}
      <SOSButton />
    </div>
  );
}
