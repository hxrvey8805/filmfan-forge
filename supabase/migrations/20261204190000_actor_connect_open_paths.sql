-- Remove the ten-connection gameplay limit while preserving the live claim
-- function's ownership, frozen-proof, deadline, lease and reward protections.
-- The endpoint's request-size bound remains unchanged.
DO $$
DECLARE definition text;
  old_check constant text := 'jsonb_array_length(p_proof) NOT BETWEEN 3 AND 21';
BEGIN
  SELECT pg_get_functiondef('public.claim_cinegeek_win(uuid,uuid,jsonb,uuid)'::regprocedure) INTO definition;
  IF strpos(definition, old_check) = 0 THEN
    RAISE EXCEPTION 'Expected Actor Connect path check not found; inspect the live function before applying';
  END IF;
  EXECUTE replace(definition, old_check, 'jsonb_array_length(p_proof) < 3');
END;
$$;
