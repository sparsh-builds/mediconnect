import { useState, useEffect } from "react";
import { onAuthStateChanged, signOut } from "firebase/auth";
import { doc, onSnapshot, updateDoc, serverTimestamp } from "firebase/firestore";
import { useNavigate } from "react-router-dom";
import { auth, db } from "../firebaseconfig";
import { useToast } from "@/hooks/use-toast";
import { Card, CardHeader, CardContent, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Bed, Save, LogOut, MapPin, AlertCircle, Plus, Minus, CheckCircle } from "lucide-react";
import { updateBedCapacity, updateBedInventory } from "@/services/api";

export default function HospitalDashboard() {
  const navigate = useNavigate();
  const { toast } = useToast();

  const [hospitalId, setHospitalId] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [newSpecialty, setNewSpecialty] = useState("");

  const [hospitalData, setHospitalData] = useState({
    name: "",
    location: "",
    pincode: "",
    phone: "",
    beds: {
      icu: { total: 0, available: 0 },
      oxygen: { total: 0, available: 0 },
      general: { total: 0, available: 0 },
    },
    rating: 0,
    reviewsCount: 0,
    emergencyOpen: true,
    lat: 0,
    lng: 0,
    waitTime: 0,
    specialties: [] as string[],
    notes: "",
  });
  const [capacityDraft, setCapacityDraft] = useState({ icu: 0, oxygen: 0, general: 0 });

  // Verify auth session and listen for real-time document updates
  useEffect(() => {
    const unsubscribeAuth = onAuthStateChanged(auth, (user) => {
      if (!user) {
        navigate("/admin");
        return;
      }

      setHospitalId(user.uid);
      setIsLoading(true);

      const hospitalRef = doc(db, "hospitals", user.uid);
      const unsubscribeDoc = onSnapshot(
        hospitalRef,
        (snapshot) => {
          if (snapshot.exists()) {
            const data = snapshot.data();
            const beds = data.beds || {
              icu: { total: 0, available: 0 },
              oxygen: { total: 0, available: 0 },
              general: { total: 0, available: 0 },
            };
            setHospitalData((prev) => ({ ...prev, ...data, beds }));
            setCapacityDraft({
              icu: Number(beds.icu?.total) || 0,
              oxygen: Number(beds.oxygen?.total) || 0,
              general: Number(beds.general?.total) || 0,
            });
          }
          setIsLoading(false);
        },
        (error) => {
          console.error("Error fetching hospital data:", error);
          setIsLoading(false);
        }
      );

      return () => unsubscribeDoc();
    });

    return () => unsubscribeAuth();
  }, [navigate]);

  const adjustBedCount = async (bedType: "icu" | "oxygen" | "general", action: "admit" | "discharge") => {
    if (!hospitalId) return;
    try {
      await updateBedInventory({ hospitalId, bedType, action });
    } catch (error: any) {
      toast({ title: "Bed update failed", description: error.message, variant: "destructive" });
    }
  };

  const handleUpdate = async () => {
    if (!hospitalId) return;
    setIsSaving(true);

    try {
      await updateBedCapacity({ hospitalId, beds: capacityDraft });
      await updateDoc(doc(db, "hospitals", hospitalId), {
        name: hospitalData.name,
        location: hospitalData.location,
        pincode: hospitalData.pincode,
        phone: hospitalData.phone,
        emergencyOpen: hospitalData.emergencyOpen,
        lat: hospitalData.lat,
        lng: hospitalData.lng,
        waitTime: hospitalData.waitTime,
        specialties: hospitalData.specialties,
        notes: hospitalData.notes,
        lastUpdated: new Date().toISOString(),
        updatedAt: serverTimestamp(),
      });

      toast({
        title: "✅ Data Saved Successfully",
        description: "Public listings now show your updated bed availability.",
      });
    } catch (error) {
      console.error("Error updating data:", error);
      toast({
        title: "❌ Update Failed",
        description: "Could not save changes. Please try again.",
        variant: "destructive",
      });
    }
    setIsSaving(false);
  };

  const handleLogout = async () => {
    try {
      await signOut(auth);
      localStorage.clear();
      toast({ title: "Logged out", description: "You have been signed out." });
      navigate("/");
    } catch (error) {
      console.error("Logout error:", error);
    }
  };

  const addSpecialty = () => {
    if (newSpecialty.trim() && !hospitalData.specialties.includes(newSpecialty.trim())) {
      setHospitalData((prev) => ({
        ...prev,
        specialties: [...prev.specialties, newSpecialty.trim()],
      }));
      setNewSpecialty("");
    }
  };

  const removeSpecialty = (index: number) => {
    setHospitalData((prev) => ({
      ...prev,
      specialties: prev.specialties.filter((_, i) => i !== index),
    }));
  };

  const totalBeds = Object.values(hospitalData.beds).reduce((total, beds) => total + beds.total, 0);

  if (isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50">
        <p className="text-muted-foreground">Loading hospital data...</p>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-gray-50 p-4 md:p-8">
      {/* Header */}
      <div className="max-w-6xl mx-auto flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 mb-6">
        <div>
          <h1 className="text-2xl md:text-3xl font-bold text-gray-900">Hospital Staff Portal</h1>
          <p className="text-sm text-gray-500">{hospitalData.name || "Manage Bed & Emergency Status"}</p>
        </div>
        <div className="flex gap-3">
          <Button variant="outline" onClick={handleLogout} className="border-red-200 text-red-600 hover:bg-red-50">
            <LogOut className="w-4 h-4 mr-2" /> Logout
          </Button>
          <Button onClick={handleUpdate} disabled={isSaving} className="bg-blue-600 hover:bg-blue-700 text-white">
            <Save className="w-4 h-4 mr-2" />
            {isSaving ? "Saving..." : "Save Changes"}
          </Button>
        </div>
      </div>

      <div className="max-w-6xl mx-auto space-y-6">
        {/* Quick Bed Inventory Section with Increment/Decrement Buttons */}
        <Card className="border-blue-100 shadow-sm">
          <CardHeader className="bg-blue-50/50 border-b border-blue-100/50">
            <CardTitle className="flex items-center space-x-2 text-blue-950 text-lg">
              <Bed className="w-5 h-5 text-blue-600" />
              <span>Real-Time Bed Counters</span>
            </CardTitle>
          </CardHeader>
          <CardContent className="pt-6">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
              {/* Available General Beds */}
              <div className="p-4 rounded-xl border bg-white shadow-xs space-y-3">
                <Label className="font-semibold text-gray-700">Available General Beds</Label>
                <div className="flex items-center justify-between gap-2">
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("general", "admit")}>
                    <Minus className="w-4 h-4" />
                  </Button>
                  <Input
                    type="number"
                    className="text-center text-xl font-bold"
                    value={hospitalData.beds.general.available}
                    readOnly
                  />
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("general", "discharge")}>
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* ICU Beds */}
              <div className="p-4 rounded-xl border bg-white shadow-xs space-y-3">
                <Label className="font-semibold text-gray-700">Available ICU Beds</Label>
                <div className="flex items-center justify-between gap-2">
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("icu", "admit")}>
                    <Minus className="w-4 h-4" />
                  </Button>
                  <Input
                    type="number"
                    className="text-center text-xl font-bold text-red-600"
                    value={hospitalData.beds.icu.available}
                    readOnly
                  />
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("icu", "discharge")}>
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Ventilator Beds */}
              <div className="p-4 rounded-xl border bg-white shadow-xs space-y-3">
                <Label className="font-semibold text-gray-700">Ventilator Beds</Label>
                <div className="flex items-center justify-between gap-2">
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("oxygen", "admit")}>
                    <Minus className="w-4 h-4" />
                  </Button>
                  <Input
                    type="number"
                    className="text-center text-xl font-bold text-blue-600"
                    value={hospitalData.beds.oxygen.available}
                    readOnly
                  />
                  <Button size="icon" variant="outline" onClick={() => adjustBedCount("oxygen", "discharge")}>
                    <Plus className="w-4 h-4" />
                  </Button>
                </div>
              </div>

              {/* Total Facility Capacity */}
              <div className="p-4 rounded-xl border bg-white shadow-xs space-y-3">
                <Label className="font-semibold text-gray-700">Total Bed Capacity</Label>
                <p className="text-center text-xl font-medium">{totalBeds}</p>
                <p className="text-xs text-muted-foreground text-center">Total configured bed capacity</p>
              </div>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Bed Capacity Configuration</CardTitle>
          </CardHeader>
          <CardContent className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            {(["general", "icu", "oxygen"] as const).map((type) => (
              <div key={type} className="space-y-2">
                <Label className="capitalize">{type === "oxygen" ? "Oxygen" : type} bed capacity</Label>
                <Input
                  type="number"
                  min={hospitalData.beds[type].available}
                  value={capacityDraft[type]}
                  onChange={(event) => setCapacityDraft({
                    ...capacityDraft,
                    [type]: Math.max(0, Number(event.target.value) || 0),
                  })}
                />
              </div>
            ))}
            <p className="sm:col-span-3 text-xs text-muted-foreground">
              New facilities begin with zero beds. Capacity cannot be set below the current available count.
            </p>
          </CardContent>
        </Card>

        {/* Emergency & Facility Details */}
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
          {/* Emergency & Wait Time */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2 text-base">
                <AlertCircle className="w-4 h-4 text-orange-500" />
                <span>Emergency Unit & Wait Time</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Emergency Department Status</Label>
                <div className="grid grid-cols-2 gap-3">
                  <Button
                    type="button"
                    variant={hospitalData.emergencyOpen ? "default" : "outline"}
                    className={hospitalData.emergencyOpen ? "bg-emerald-600 hover:bg-emerald-700" : ""}
                    onClick={() => setHospitalData({ ...hospitalData, emergencyOpen: true })}
                  >
                    <CheckCircle className="w-4 h-4 mr-2" /> Open (Accepting)
                  </Button>
                  <Button
                    type="button"
                    variant={!hospitalData.emergencyOpen ? "destructive" : "outline"}
                    onClick={() => setHospitalData({ ...hospitalData, emergencyOpen: false })}
                  >
                    Closed (Full)
                  </Button>
                </div>
              </div>

              <div className="space-y-2">
                <Label>Estimated ER Wait Time (Minutes)</Label>
                <Input
                  type="number"
                  value={hospitalData.waitTime}
                  onChange={(e) => setHospitalData({ ...hospitalData, waitTime: parseInt(e.target.value) || 0 })}
                  placeholder="e.g. 15"
                />
              </div>

              <div className="space-y-2">
                <Label>Emergency Contact Phone</Label>
                <Input
                  type="tel"
                  value={hospitalData.phone}
                  onChange={(e) => setHospitalData({ ...hospitalData, phone: e.target.value })}
                  placeholder="Direct emergency line"
                />
              </div>
            </CardContent>
          </Card>

          {/* Hospital Address & Location */}
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center space-x-2 text-base">
                <MapPin className="w-4 h-4 text-blue-500" />
                <span>Hospital Profile & Coordinates</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="space-y-2">
                <Label>Hospital Name</Label>
                <Input
                  value={hospitalData.name}
                  onChange={(e) => setHospitalData({ ...hospitalData, name: e.target.value })}
                  placeholder="Official hospital name"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>City / Area</Label>
                  <Input
                    value={hospitalData.location}
                    onChange={(e) => setHospitalData({ ...hospitalData, location: e.target.value })}
                    placeholder="City"
                  />
                </div>
                <div className="space-y-2">
                  <Label>Pincode</Label>
                  <Input
                    value={hospitalData.pincode}
                    onChange={(e) => setHospitalData({ ...hospitalData, pincode: e.target.value })}
                    placeholder="Pincode"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-2">
                  <Label>Latitude</Label>
                  <Input
                    type="number"
                    value={hospitalData.lat}
                    onChange={(e) => setHospitalData({ ...hospitalData, lat: parseFloat(e.target.value) || 0 })}
                  />
                </div>
                <div className="space-y-2">
                  <Label>Longitude</Label>
                  <Input
                    type="number"
                    value={hospitalData.lng}
                    onChange={(e) => setHospitalData({ ...hospitalData, lng: parseFloat(e.target.value) || 0 })}
                  />
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Specialties & Notes */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Specialties & Live Announcements</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="space-y-2">
              <Label>Add Specialization (Cardiology, Trauma, Pediatrics, etc.)</Label>
              <div className="flex gap-2">
                <Input
                  value={newSpecialty}
                  onChange={(e) => setNewSpecialty(e.target.value)}
                  placeholder="Type department..."
                  onKeyDown={(e) => e.key === "Enter" && (e.preventDefault(), addSpecialty())}
                />
                <Button type="button" onClick={addSpecialty}>Add</Button>
              </div>
              <div className="flex flex-wrap gap-2 pt-2">
                {hospitalData.specialties.map((s, idx) => (
                  <span key={idx} className="bg-blue-50 text-blue-700 border border-blue-200 px-2.5 py-1 rounded-full text-xs font-medium flex items-center gap-1.5">
                    {s}
                    <button type="button" onClick={() => removeSpecialty(idx)} className="hover:text-blue-900 font-bold">×</button>
                  </span>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <Label>Public Notice / Notes (Shown to patients)</Label>
              <Textarea
                value={hospitalData.notes}
                onChange={(e) => setHospitalData({ ...hospitalData, notes: e.target.value })}
                placeholder="e.g. Oxygen plant operational, triage desk active at Gate 2"
                rows={3}
              />
            </div>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}