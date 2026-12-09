-- Live location sharing (single upserted latest location per user)
-- Supports both active SOS emergency mode and user-controlled normal-mode sharing.

CREATE TABLE IF NOT EXISTS public.user_live_locations (
    user_id            UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    incident_id        UUID REFERENCES public.incidents(id) ON DELETE SET NULL,
    mode               TEXT NOT NULL DEFAULT 'off' CHECK (mode IN ('off', 'normal', 'emergency')),
    is_sharing         BOOLEAN NOT NULL DEFAULT false,
    latitude           DOUBLE PRECISION CHECK (latitude IS NULL OR (latitude >= -90.0 AND latitude <= 90.0)),
    longitude          DOUBLE PRECISION CHECK (longitude IS NULL OR (longitude >= -180.0 AND longitude <= 180.0)),
    accuracy_m         REAL CHECK (accuracy_m IS NULL OR (accuracy_m >= 0.0 AND accuracy_m <= 100000.0)),
    recorded_at        TIMESTAMPTZ,
    server_received_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT chk_live_location_mode_sharing CHECK (
        (mode = 'off' AND is_sharing = false)
        OR (mode IN ('normal', 'emergency') AND is_sharing = true)
    ),
    CONSTRAINT chk_live_location_coords_pair CHECK (
        (latitude IS NULL) = (longitude IS NULL)
    )
);

CREATE INDEX IF NOT EXISTS idx_user_live_locations_sharing
    ON public.user_live_locations(user_id, is_sharing);

DROP TRIGGER IF EXISTS update_user_live_locations_updated_at ON public.user_live_locations;
CREATE TRIGGER update_user_live_locations_updated_at
    BEFORE UPDATE ON public.user_live_locations
    FOR EACH ROW EXECUTE PROCEDURE update_updated_at_column();

ALTER TABLE public.user_live_locations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Owners can read own live location" ON public.user_live_locations;
CREATE POLICY "Owners can read own live location"
    ON public.user_live_locations FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Accepted guardians can read linked user live location" ON public.user_live_locations;
CREATE POLICY "Accepted guardians can read linked user live location"
    ON public.user_live_locations FOR SELECT
    USING (
        EXISTS (
            SELECT 1
            FROM public.guardian_links gl
            WHERE gl.owner_id = user_live_locations.user_id
              AND gl.guardian_id = auth.uid()
              AND gl.status = 'accepted'
              AND gl.revoked_at IS NULL
        )
    );

-- Toggle normal-mode live location sharing on/off for the authenticated owner.
CREATE OR REPLACE FUNCTION public.set_live_location_sharing(
    p_user_id UUID,
    p_enabled BOOLEAN
)
RETURNS SETOF public.user_live_locations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_active_incident_id UUID;
    v_row public.user_live_locations%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    SELECT i.id INTO v_active_incident_id
    FROM public.incidents i
    WHERE i.owner_id = p_user_id
      AND i.status IN ('active', 'acknowledged')
      AND i.share_location = true
      AND i.expires_at > now()
    ORDER BY i.created_at DESC
    LIMIT 1;

    IF p_enabled THEN
        INSERT INTO public.user_live_locations (user_id, incident_id, mode, is_sharing, server_received_at)
        VALUES (
            p_user_id,
            v_active_incident_id,
            CASE WHEN v_active_incident_id IS NOT NULL THEN 'emergency' ELSE 'normal' END,
            true,
            now()
        )
        ON CONFLICT (user_id) DO UPDATE
        SET
            incident_id = COALESCE(v_active_incident_id, NULL),
            mode        = CASE WHEN v_active_incident_id IS NOT NULL THEN 'emergency' ELSE 'normal' END,
            is_sharing  = true,
            updated_at  = now()
        RETURNING * INTO v_row;
    ELSE
        IF v_active_incident_id IS NOT NULL THEN
            -- Active SOS keeps emergency sharing active until the incident is resolved.
            INSERT INTO public.user_live_locations (user_id, incident_id, mode, is_sharing, server_received_at)
            VALUES (p_user_id, v_active_incident_id, 'emergency', true, now())
            ON CONFLICT (user_id) DO UPDATE
            SET
                incident_id = v_active_incident_id,
                mode        = 'emergency',
                is_sharing  = true,
                updated_at  = now()
            RETURNING * INTO v_row;
        ELSE
            INSERT INTO public.user_live_locations (user_id, incident_id, mode, is_sharing, server_received_at)
            VALUES (p_user_id, NULL, 'off', false, now())
            ON CONFLICT (user_id) DO UPDATE
            SET
                incident_id = NULL,
                mode        = 'off',
                is_sharing  = false,
                updated_at  = now()
            RETURNING * INTO v_row;
        END IF;
    END IF;

    RETURN NEXT v_row;
END;
$$;

-- Upsert the single latest live location row for the authenticated owner.
CREATE OR REPLACE FUNCTION public.upsert_user_live_location(
    p_user_id     UUID,
    p_latitude    DOUBLE PRECISION,
    p_longitude   DOUBLE PRECISION,
    p_accuracy_m  REAL,
    p_recorded_at TIMESTAMPTZ,
    p_mode        TEXT,
    p_incident_id UUID DEFAULT NULL
)
RETURNS SETOF public.user_live_locations
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
    v_incident public.incidents%ROWTYPE;
    v_existing public.user_live_locations%ROWTYPE;
    v_row      public.user_live_locations%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_user_id THEN
        RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
    END IF;

    IF p_latitude IS NULL OR p_latitude < -90.0 OR p_latitude > 90.0
       OR p_longitude IS NULL OR p_longitude < -180.0 OR p_longitude > 180.0
       OR (p_accuracy_m IS NOT NULL AND (p_accuracy_m < 0.0 OR p_accuracy_m > 100000.0)) THEN
        RAISE EXCEPTION 'INVALID_LOCATION' USING ERRCODE = '22023';
    END IF;

    IF p_recorded_at IS NULL
       OR p_recorded_at > now() + interval '5 minutes'
       OR p_recorded_at < now() - interval '24 hours' THEN
        RAISE EXCEPTION 'INVALID_TIMESTAMP' USING ERRCODE = '22023';
    END IF;

    IF p_mode NOT IN ('normal', 'emergency') THEN
        RAISE EXCEPTION 'INVALID_MODE' USING ERRCODE = '22023';
    END IF;

    IF p_mode = 'emergency' THEN
        IF p_incident_id IS NOT NULL THEN
            SELECT i.* INTO v_incident
            FROM public.incidents i
            WHERE i.id = p_incident_id AND i.owner_id = p_user_id
            FOR UPDATE;
        ELSE
            SELECT i.* INTO v_incident
            FROM public.incidents i
            WHERE i.owner_id = p_user_id
              AND i.status IN ('active', 'acknowledged')
              AND i.expires_at > now()
            ORDER BY i.created_at DESC
            LIMIT 1
            FOR UPDATE;
        END IF;

        IF NOT FOUND
           OR v_incident.status NOT IN ('active', 'acknowledged')
           OR NOT v_incident.share_location
           OR v_incident.expires_at <= now() THEN
            RAISE EXCEPTION 'SHARING_INACTIVE' USING ERRCODE = '23514';
        END IF;

        INSERT INTO public.user_live_locations (
            user_id, incident_id, mode, is_sharing,
            latitude, longitude, accuracy_m, recorded_at, server_received_at
        )
        VALUES (
            p_user_id, v_incident.id, 'emergency', true,
            p_latitude, p_longitude, p_accuracy_m, p_recorded_at, now()
        )
        ON CONFLICT (user_id) DO UPDATE
        SET
            incident_id        = v_incident.id,
            mode               = 'emergency',
            is_sharing         = true,
            latitude           = CASE
                WHEN public.user_live_locations.recorded_at IS NULL
                  OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
                  OR public.user_live_locations.mode <> 'emergency'
                THEN EXCLUDED.latitude ELSE public.user_live_locations.latitude END,
            longitude          = CASE
                WHEN public.user_live_locations.recorded_at IS NULL
                  OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
                  OR public.user_live_locations.mode <> 'emergency'
                THEN EXCLUDED.longitude ELSE public.user_live_locations.longitude END,
            accuracy_m         = CASE
                WHEN public.user_live_locations.recorded_at IS NULL
                  OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
                  OR public.user_live_locations.mode <> 'emergency'
                THEN EXCLUDED.accuracy_m ELSE public.user_live_locations.accuracy_m END,
            recorded_at        = CASE
                WHEN public.user_live_locations.recorded_at IS NULL
                  OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
                  OR public.user_live_locations.mode <> 'emergency'
                THEN EXCLUDED.recorded_at ELSE public.user_live_locations.recorded_at END,
            server_received_at = now(),
            updated_at         = now()
        RETURNING * INTO v_row;

        RETURN NEXT v_row;
        RETURN;
    END IF;

    -- Normal mode: sharing must currently be enabled for this user.
    SELECT ull.* INTO v_existing
    FROM public.user_live_locations ull
    WHERE ull.user_id = p_user_id
    FOR UPDATE;

    IF NOT FOUND OR NOT v_existing.is_sharing OR v_existing.mode = 'off' THEN
        RAISE EXCEPTION 'SHARING_INACTIVE' USING ERRCODE = '23514';
    END IF;

    IF v_existing.recorded_at IS NOT NULL AND p_recorded_at < v_existing.recorded_at THEN
        RETURN NEXT v_existing;
        RETURN;
    END IF;

    UPDATE public.user_live_locations
    SET
        latitude           = p_latitude,
        longitude          = p_longitude,
        accuracy_m         = p_accuracy_m,
        recorded_at        = p_recorded_at,
        server_received_at = now(),
        updated_at         = now()
    WHERE user_id = p_user_id
    RETURNING * INTO v_row;

    RETURN NEXT v_row;
END;
$$;

-- Keep user_live_locations synchronized when /incidents/{id}/location or /incidents/{id}/resolve is used.
CREATE OR REPLACE FUNCTION public.submit_incident_location(
    p_incident_id UUID, p_owner_id UUID, p_latitude DOUBLE PRECISION, p_longitude DOUBLE PRECISION,
    p_accuracy_m REAL, p_captured_at TIMESTAMPTZ, p_expires_at TIMESTAMPTZ
)
RETURNS TABLE(id UUID, incident_id UUID, latitude DOUBLE PRECISION, longitude DOUBLE PRECISION,
    accuracy_m REAL, captured_at TIMESTAMPTZ, expires_at TIMESTAMPTZ)
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_incident public.incidents%ROWTYPE; v_location public.incident_locations%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_owner_id THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
    SELECT i.* INTO v_incident FROM public.incidents i
     WHERE i.id = p_incident_id AND i.owner_id = p_owner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '02000'; END IF;
    IF v_incident.status NOT IN ('active', 'acknowledged') THEN RAISE EXCEPTION 'INCIDENT_CLOSED' USING ERRCODE = '23514'; END IF;
    IF NOT v_incident.share_location THEN RAISE EXCEPTION 'LOCATION_SHARING_DISABLED' USING ERRCODE = '23514'; END IF;

    SELECT il.* INTO v_location FROM public.incident_locations il
     WHERE il.incident_id = p_incident_id AND il.captured_at = p_captured_at
     ORDER BY il.created_at DESC LIMIT 1;
    IF FOUND THEN
        IF (v_location.latitude, v_location.longitude, v_location.accuracy_m)
           IS DISTINCT FROM (p_latitude, p_longitude, p_accuracy_m)
          THEN RAISE EXCEPTION 'LOCATION_CONFLICT' USING ERRCODE = '23505'; END IF;
    ELSE
        INSERT INTO public.incident_locations(incident_id, latitude, longitude, accuracy_m, captured_at, expires_at)
        VALUES (p_incident_id, p_latitude, p_longitude, p_accuracy_m, p_captured_at,
            LEAST(p_expires_at, now() + interval '48 hours', p_captured_at + interval '48 hours'))
        RETURNING * INTO v_location;
    END IF;

    INSERT INTO public.user_live_locations (
        user_id, incident_id, mode, is_sharing,
        latitude, longitude, accuracy_m, recorded_at, server_received_at
    )
    VALUES (
        p_owner_id, p_incident_id, 'emergency', true,
        p_latitude, p_longitude, p_accuracy_m, p_captured_at, now()
    )
    ON CONFLICT (user_id) DO UPDATE
    SET
        incident_id        = p_incident_id,
        mode               = 'emergency',
        is_sharing         = true,
        latitude           = CASE
            WHEN public.user_live_locations.recorded_at IS NULL
              OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
              OR public.user_live_locations.mode <> 'emergency'
            THEN EXCLUDED.latitude ELSE public.user_live_locations.latitude END,
        longitude          = CASE
            WHEN public.user_live_locations.recorded_at IS NULL
              OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
              OR public.user_live_locations.mode <> 'emergency'
            THEN EXCLUDED.longitude ELSE public.user_live_locations.longitude END,
        accuracy_m         = CASE
            WHEN public.user_live_locations.recorded_at IS NULL
              OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
              OR public.user_live_locations.mode <> 'emergency'
            THEN EXCLUDED.accuracy_m ELSE public.user_live_locations.accuracy_m END,
        recorded_at        = CASE
            WHEN public.user_live_locations.recorded_at IS NULL
              OR EXCLUDED.recorded_at >= public.user_live_locations.recorded_at
              OR public.user_live_locations.mode <> 'emergency'
            THEN EXCLUDED.recorded_at ELSE public.user_live_locations.recorded_at END,
        server_received_at = now(),
        updated_at         = now();

    RETURN QUERY SELECT v_location.id, v_location.incident_id, v_location.latitude, v_location.longitude,
        v_location.accuracy_m, v_location.captured_at, v_location.expires_at;
END;
$$;

CREATE OR REPLACE FUNCTION public.resolve_incident(p_incident_id UUID, p_owner_id UUID)
RETURNS SETOF public.incidents LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE v_incident public.incidents%ROWTYPE;
BEGIN
    IF auth.uid() IS DISTINCT FROM p_owner_id THEN RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501'; END IF;
    SELECT * INTO v_incident FROM public.incidents WHERE id = p_incident_id AND owner_id = p_owner_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND' USING ERRCODE = '02000'; END IF;
    IF v_incident.status = 'resolved' THEN
        UPDATE public.user_live_locations
        SET is_sharing = false, mode = 'off', incident_id = NULL, updated_at = now()
        WHERE user_id = p_owner_id AND incident_id = p_incident_id;
        RETURN NEXT v_incident;
        RETURN;
    END IF;
    IF v_incident.status NOT IN ('active', 'acknowledged') THEN RAISE EXCEPTION 'CONFLICT' USING ERRCODE = '23514'; END IF;
    UPDATE public.incidents SET status = 'resolved', resolved_at = now(), updated_at = now()
     WHERE id = p_incident_id RETURNING * INTO v_incident;
    UPDATE public.user_live_locations
    SET is_sharing = false, mode = 'off', incident_id = NULL, updated_at = now()
    WHERE user_id = p_owner_id AND incident_id = p_incident_id;
    RETURN NEXT v_incident;
END;
$$;

REVOKE ALL ON FUNCTION public.set_live_location_sharing(UUID, BOOLEAN) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.set_live_location_sharing(UUID, BOOLEAN) TO authenticated;

REVOKE ALL ON FUNCTION public.upsert_user_live_location(UUID, DOUBLE PRECISION, DOUBLE PRECISION, REAL, TIMESTAMPTZ, TEXT, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.upsert_user_live_location(UUID, DOUBLE PRECISION, DOUBLE PRECISION, REAL, TIMESTAMPTZ, TEXT, UUID) TO authenticated;

REVOKE ALL ON FUNCTION public.submit_incident_location(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, REAL, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.submit_incident_location(UUID, UUID, DOUBLE PRECISION, DOUBLE PRECISION, REAL, TIMESTAMPTZ, TIMESTAMPTZ) TO authenticated;

REVOKE ALL ON FUNCTION public.resolve_incident(UUID, UUID) FROM PUBLIC, anon, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_incident(UUID, UUID) TO authenticated;

ALTER TABLE public.user_live_locations REPLICA IDENTITY FULL;

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_publication WHERE pubname = 'supabase_realtime') THEN
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'user_live_locations'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.user_live_locations;
        END IF;
        IF NOT EXISTS (
            SELECT 1 FROM pg_publication_tables
            WHERE pubname = 'supabase_realtime' AND schemaname = 'public' AND tablename = 'incidents'
        ) THEN
            ALTER PUBLICATION supabase_realtime ADD TABLE public.incidents;
        END IF;
    END IF;
END $$;
