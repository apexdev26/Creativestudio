"use client";
import { MfaEnrollment } from "./mfa-enrollment";

export function MfaSetupFlow({ next }: { next: string }) {
  return (
    <MfaEnrollment
      onEnrolled={() => {
        window.location.href = next;
      }}
    />
  );
}
