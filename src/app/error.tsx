"use client";
export default function Error({ reset }: { reset: () => void }) { return <div className="p-16 text-center"><h1 className="text-xl font-bold">Something went wrong</h1><button className="btn-primary mt-4" onClick={reset}>Try again</button></div>; }
