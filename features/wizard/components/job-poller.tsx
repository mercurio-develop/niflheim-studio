"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

// While a GPU job runs (or waits its turn), refresh the server-rendered step every 2 s, and for 6 s
// after the last one ends: a job the server chains on (the turnaround's sheet) starts a moment
// later, and stopping at once left the page showing nothing running while it did.
export function JobPoller({ running }: { running: boolean }) {
  const router = useRouter();
  const [tail, setTail] = useState(0);
  const [was, setWas] = useState(running);
  if (was !== running) {
    setWas(running);
    if (!running) setTail(3);
  }
  useEffect(() => {
    if (running) {
      const t = setInterval(() => router.refresh(), 2000);
      return () => clearInterval(t);
    }
    if (tail <= 0) return;
    const t = setTimeout(() => {
      router.refresh();
      setTail((n) => n - 1);
    }, 2000);
    return () => clearTimeout(t);
  }, [running, tail, router]);
  return null;
}
