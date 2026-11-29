export interface CitizenProfile {
  id: string;
  email: string | null;
  display_name: string | null;
  avatar_url: string | null;
}

export interface CitizenProfileResponse {
  data: CitizenProfile;
  meta: {
    audit_event_recorded?: boolean;
  };
}

export interface CitizenProfilePatch {
  display_name?: string | null;
  avatar_url?: string | null;
}
