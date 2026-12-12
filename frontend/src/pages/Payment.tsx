import { useState, useEffect } from "react";
import { useNavigate } from "react-router-dom";
import Header from "@/components/Header";
import Footer from "@/components/Footer";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import {
  ShieldCheck,
  Building2,
  Calendar,
  Clock,
  User,
  CreditCard,
  CheckCircle2,
  Lock,
  Loader2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/contexts/AuthContext";
import { createAppointmentBooking, createRazorpayOrder } from "@/services/api";

declare global {
  interface Window {
    Razorpay: any;
  }
}

const loadRazorpayScript = (): Promise<boolean> => {
  return new Promise((resolve) => {
    if (window.Razorpay) {
      resolve(true);
      return;
    }
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.onload = () => resolve(true);
    script.onerror = () => resolve(false);
    document.body.appendChild(script);
  });
};

const Payment = () => {
  const navigate = useNavigate();
  const { user } = useAuth();
  const [bookingData, setBookingData] = useState<any>(null);
  const [isProcessing, setIsProcessing] = useState(false);

  useEffect(() => {
    const raw = sessionStorage.getItem("pendingBooking");
    if (!raw) {
      toast.error("No active consultation session found.");
      navigate("/doctors");
      return;
    }
    setBookingData(JSON.parse(raw));
  }, [navigate]);

  const finalizeBooking = async (response: {
    razorpay_payment_id: string;
    razorpay_order_id: string;
    razorpay_signature: string;
  }) => {
    try {
      const appointment = await createAppointmentBooking({
        doctorId: bookingData.doctorId,
        slotTime: bookingData.time,
        date: bookingData.date,
        consultationMode: bookingData.consultationMode,
        patientPhone: bookingData.patientPhone,
        razorpayPaymentId: response.razorpay_payment_id,
        razorpayOrderId: response.razorpay_order_id,
        razorpaySignature: response.razorpay_signature,
      });

      sessionStorage.setItem("lastConfirmedToken", JSON.stringify(appointment));
      sessionStorage.removeItem("pendingBooking");

      toast.success("Payment Received & OPD Token Generated!", {
        description: `Token ID: ${appointment.tokenId}`,
      });

      navigate("/patient-dashboard");
    } catch (err: any) {
      console.error("Booking failed:", err);
      toast.error(err.message || "Failed to verify payment and record booking.");
    } finally {
      setIsProcessing(false);
    }
  };

  const handleRazorpayPayment = async () => {
    if (!bookingData) return;
    setIsProcessing(true);

    try {
      if (user?.role !== "patient") throw new Error("Sign in with a patient account to book.");
      const key = import.meta.env.VITE_RAZORPAY_KEY_ID;
      if (!key) throw new Error("Missing required configuration: VITE_RAZORPAY_KEY_ID");
      const isLoaded = await loadRazorpayScript();
      if (!isLoaded) throw new Error("Failed to load the Razorpay checkout.");

      const order = await createRazorpayOrder({
        doctorId: bookingData.doctorId,
        slotTime: bookingData.time,
        date: bookingData.date,
      });
      const options = {
        key,
        amount: order.amount,
        currency: order.currency,
        name: "MediConnect Healthcare",
        description: `OPD Consultation: ${bookingData.doctor}`,
        image: "/hero-doctor.png",
        order_id: order.id,
        prefill: {
          name: user.name || "Patient",
          email: user.email || "",
          contact: bookingData.patientPhone || "",
        },
        theme: { color: "#0f172a" },
        handler: async (response: {
          razorpay_payment_id: string;
          razorpay_order_id: string;
          razorpay_signature: string;
        }) => finalizeBooking(response),
        modal: {
          ondismiss: () => {
            toast.info("Payment canceled.");
            setIsProcessing(false);
          },
        },
      };

      const rzp = new window.Razorpay(options);
      rzp.on("payment.failed", (response: any) => {
        toast.error(`Payment failed: ${response.error.description}`);
        setIsProcessing(false);
      });
      rzp.open();
    } catch (err: any) {
      toast.error(err.message || "Could not initialize payment.");
      setIsProcessing(false);
    }
  };

  if (!bookingData) return null;

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col justify-between">
      <Header />

      <main className="container mx-auto px-4 py-10 max-w-4xl flex-1">
        <div className="mb-6 text-center">
          <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900">
            Confirm & Pay
          </h1>
          <p className="text-xs sm:text-sm text-slate-500 mt-1">
            Complete transaction to lock your consultation slot and issue your digital OPD token
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-12 gap-8 items-start">
          {/* Summary Card */}
          <div className="md:col-span-6 space-y-4">
            <Card className="border border-slate-200/90 shadow-xs bg-white rounded-2xl">
              <CardHeader className="pb-3 border-b border-slate-100">
                <CardTitle className="text-base font-bold text-slate-900">
                  Consultation Summary
                </CardTitle>
                <CardDescription className="text-xs">
                  {bookingData.consultationMode}
                </CardDescription>
              </CardHeader>

              <CardContent className="pt-4 space-y-3.5 text-xs text-slate-700">
                <div className="flex items-start justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <User className="w-3.5 h-3.5 text-sky-600" /> Specialist
                  </span>
                  <div className="text-right">
                    <p className="font-bold text-slate-900">{bookingData.doctor}</p>
                    <p className="text-slate-500">{bookingData.specialty}</p>
                  </div>
                </div>

                <div className="flex items-start justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Building2 className="w-3.5 h-3.5 text-sky-600" /> Facility
                  </span>
                  <span className="font-semibold text-slate-900 text-right">
                    {bookingData.hospital}
                  </span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-sky-600" /> Date
                  </span>
                  <span className="font-semibold text-slate-900">{bookingData.date}</span>
                </div>

                <div className="flex items-center justify-between">
                  <span className="text-slate-500 flex items-center gap-1.5">
                    <Clock className="w-3.5 h-3.5 text-sky-600" /> Time Window
                  </span>
                  <span className="font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                    {bookingData.time}
                  </span>
                </div>

                <Separator />

                <div className="space-y-1.5 pt-1">
                  <div className="flex justify-between text-slate-500">
                    <span>Consultation Fee</span>
                    <span>₹{bookingData.fee}</span>
                  </div>
                  <div className="flex justify-between text-slate-500">
                    <span>Digital Token & Queue Processing</span>
                    <span className="text-emerald-600 font-semibold">FREE</span>
                  </div>
                  <div className="flex justify-between text-slate-900 font-bold text-base pt-2 border-t">
                    <span>Total Payable</span>
                    <span className="text-slate-900">₹{bookingData.fee}</span>
                  </div>
                </div>
              </CardContent>
            </Card>

            <div className="p-3.5 bg-sky-50/60 border border-sky-200/80 rounded-xl flex items-center gap-3 text-xs text-sky-900">
              <ShieldCheck className="w-5 h-5 text-sky-600 shrink-0" />
              <span>
                Slot held for 10 minutes. Instant refund available if cancelled 2 hours prior.
              </span>
            </div>
          </div>

          {/* Payment Gateways */}
          <div className="md:col-span-6 space-y-4">
            <Card className="border border-slate-200/90 shadow-xs bg-white rounded-2xl">
              <CardHeader className="pb-3 border-b border-slate-100">
                <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
                  <Lock className="w-4 h-4 text-emerald-600" /> Payment & Token Issuance
                </CardTitle>
                <CardDescription className="text-xs">
                  Secure Razorpay Checkout
                </CardDescription>
              </CardHeader>

              <CardContent className="pt-5 space-y-4">
                <div className="p-4 rounded-xl bg-slate-50 border border-slate-200/80 space-y-2.5">
                  <p className="text-xs font-bold text-slate-800">Supported Payment Channels:</p>
                  <div className="grid grid-cols-2 gap-2 text-xs text-slate-600">
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Instant UPI QR
                    </span>
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Google Pay / PhonePe
                    </span>
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> Credit & Debit Cards
                    </span>
                    <span className="flex items-center gap-1.5">
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" /> NetBanking
                    </span>
                  </div>
                </div>

                <Button
                  onClick={handleRazorpayPayment}
                  disabled={isProcessing}
                  className="w-full h-12 bg-slate-900 hover:bg-sky-900 text-white font-bold rounded-xl shadow-md text-sm transition-all"
                >
                  {isProcessing ? (
                    <span className="flex items-center gap-2">
                      <Loader2 className="w-4 h-4 animate-spin" />
                      Processing Token...
                    </span>
                  ) : (
                    <span className="flex items-center gap-2">
                      <CreditCard className="w-4 h-4" />
                      Pay ₹{bookingData.fee} with Razorpay
                    </span>
                  )}
                </Button>

              </CardContent>
            </Card>
          </div>
        </div>
      </main>

      <Footer />
    </div>
  );
};

export default Payment;