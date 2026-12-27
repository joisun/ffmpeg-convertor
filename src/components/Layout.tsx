import Header from "./Header";
import { Toaster } from "@/components/ui/toaster";
import VideoToX from "@/pages/VideoToX";

export default function Layout() {
  return (
    <div className="flex min-h-dvh flex-col bg-background lg:h-dvh lg:min-h-0 lg:overflow-hidden">
      <Header />
      <main className="flex flex-1 flex-col lg:min-h-0 lg:overflow-hidden">
        <VideoToX />
      </main>
      <Toaster />
    </div>
  );
}
