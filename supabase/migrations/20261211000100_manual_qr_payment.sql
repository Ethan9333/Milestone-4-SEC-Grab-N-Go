-- Apply once to the existing reviewed schema. Payment verification is manual.
BEGIN;

ALTER TABLE public.stalls
  ADD COLUMN payment_qr_path text,
  ADD COLUMN payment_qr_provider text,
  ADD COLUMN payment_qr_recipient_name text,
  ADD CONSTRAINT stalls_payment_qr_details_check CHECK (
    (payment_qr_path IS NULL AND payment_qr_provider IS NULL AND payment_qr_recipient_name IS NULL)
    OR (payment_qr_path IS NOT NULL AND payment_qr_provider IS NOT NULL
      AND (payment_qr_provider IN ('GCash', 'Maya')
        OR (payment_qr_provider ~ '^Bank: [^[:space:][:cntrl:]][^[:cntrl:]]{0,79}$'
          AND payment_qr_provider = btrim(payment_qr_provider)))
      AND payment_qr_recipient_name IS NOT NULL
      AND char_length(btrim(payment_qr_recipient_name)) BETWEEN 1 AND 100)
  ),
  ADD COLUMN payment_qr_assignment_started_at timestamptz NOT NULL DEFAULT statement_timestamp();

CREATE FUNCTION public.clear_payment_qr_on_vendor_change()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
  NEW.payment_qr_path := NULL;
  NEW.payment_qr_provider := NULL;
  NEW.payment_qr_recipient_name := NULL;
  NEW.payment_qr_assignment_started_at := clock_timestamp();
  RETURN NEW;
END;
$$;

CREATE TRIGGER clear_payment_qr_on_vendor_change
BEFORE UPDATE ON public.stalls
FOR EACH ROW WHEN (OLD.vendor_id IS DISTINCT FROM NEW.vendor_id)
EXECUTE FUNCTION public.clear_payment_qr_on_vendor_change();

REVOKE EXECUTE ON FUNCTION public.clear_payment_qr_on_vendor_change()
  FROM PUBLIC, anon, authenticated;
ALTER TABLE public.orders
  ADD COLUMN payment_qr_path text,
  ADD COLUMN payment_qr_provider text,
  ADD COLUMN payment_qr_recipient_name text,
  ADD COLUMN payment_stall_name text,
  ADD COLUMN payment_vendor_id uuid,
  ADD COLUMN payment_assignment_started_at timestamptz,
  ADD COLUMN payment_review_attempt integer NOT NULL DEFAULT 0,
  ADD CONSTRAINT orders_payment_review_attempt_check CHECK (payment_review_attempt >= 0);

ALTER TABLE public.order_items ADD COLUMN item_name text;

CREATE INDEX orders_unpaid_payment_qr_lookup ON public.orders (customer_id, stall_id, payment_qr_path)
  WHERE order_status = 'pending_payment' AND payment_status = 'pending' AND payment_qr_path IS NOT NULL;

-- New unpaid QR drafts are customer-only. Keep the original scope for legacy and submitted orders.
ALTER POLICY "Vendors read their stall orders" ON public.orders USING (
  (payment_qr_path IS NULL OR payment_status <> 'pending') AND EXISTS (
    SELECT 1 FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
    WHERE s.id = orders.stall_id AND p.id = (SELECT auth.uid())
      AND p.role = 'vendor' AND NOT p.is_suspended
  )
);
ALTER POLICY "Vendors read their stall order items" ON public.order_items USING (
  EXISTS (
    SELECT 1 FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
    JOIN public.orders o ON o.id = order_items.order_id AND o.stall_id = s.id
    WHERE s.id = order_items.stall_id AND p.id = (SELECT auth.uid())
      AND p.role = 'vendor' AND NOT p.is_suspended
      AND (o.payment_qr_path IS NULL OR o.payment_status <> 'pending')
  )
);


INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES ('stall-payment-qr', 'stall-payment-qr', false, 1048576, ARRAY['image/png', 'image/jpeg']);

CREATE FUNCTION public.may_manage_payment_qr(p_path text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT p_path ~ '^[1-9][0-9]*/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}\.(png|jpeg)$'
    AND EXISTS (
      SELECT 1 FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
      WHERE s.id::text = split_part(p_path, '/', 1) AND p.id = auth.uid()
        AND p.role = 'vendor' AND NOT p.is_suspended
    );
$$;

CREATE FUNCTION public.may_read_payment_qr(p_path text, p_owner_id text, p_uploaded_at timestamptz)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = '' AS $$
  SELECT EXISTS (
    SELECT 1 FROM public.stalls s
    WHERE s.id::text = split_part(p_path, '/', 1)
      AND s.vendor_id::text = p_owner_id
      AND p_uploaded_at >= s.payment_qr_assignment_started_at
      AND (
        public.may_manage_payment_qr(p_path)
        OR (s.payment_qr_path = p_path AND s.is_open
          AND EXISTS (SELECT 1 FROM public.profiles v WHERE v.id = s.vendor_id AND v.role = 'vendor' AND NOT v.is_suspended)
          AND EXISTS (
          SELECT 1 FROM public.orders o JOIN public.profiles p ON p.id = o.customer_id
          WHERE p.id = auth.uid() AND p.role = 'customer' AND NOT p.is_suspended
            AND o.stall_id = s.id AND o.payment_qr_path = p_path
            AND o.payment_vendor_id = s.vendor_id
            AND o.payment_assignment_started_at = s.payment_qr_assignment_started_at
            AND o.payment_status = 'pending' AND o.order_status = 'pending_payment'
        ))
      )
  );
$$;

-- Restrictive guards also apply if a pre-existing permissive Storage policy is broad.
CREATE POLICY "payment QR insert guard" ON storage.objects AS RESTRICTIVE FOR INSERT TO public
  WITH CHECK (bucket_id <> 'stall-payment-qr' OR public.may_manage_payment_qr(name));
CREATE POLICY "payment QR select guard" ON storage.objects AS RESTRICTIVE FOR SELECT TO public
  USING (bucket_id <> 'stall-payment-qr' OR public.may_read_payment_qr(name, owner_id, created_at));
CREATE POLICY "payment QR update guard" ON storage.objects AS RESTRICTIVE FOR UPDATE TO public
  USING (bucket_id <> 'stall-payment-qr') WITH CHECK (bucket_id <> 'stall-payment-qr');
CREATE POLICY "payment QR delete guard" ON storage.objects AS RESTRICTIVE FOR DELETE TO public
  USING (bucket_id <> 'stall-payment-qr');
CREATE POLICY "Assigned vendor uploads payment QR" ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (bucket_id = 'stall-payment-qr');
CREATE POLICY "Authorized accounts read payment QR" ON storage.objects FOR SELECT TO authenticated
  USING (bucket_id = 'stall-payment-qr');

-- Publish immutable object versions with compare-and-set on the active pointer.
CREATE FUNCTION public.set_stall_payment_qr(
  p_stall_id bigint, p_path text, p_previous_path text, p_provider text, p_recipient_name text
)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_stall public.stalls%ROWTYPE;
BEGIN
  SELECT * INTO v_stall FROM public.stalls WHERE id = p_stall_id FOR UPDATE;
  IF NOT FOUND OR v_stall.vendor_id IS DISTINCT FROM auth.uid()
     OR split_part(p_path, '/', 1) IS DISTINCT FROM p_stall_id::text
     OR public.may_manage_payment_qr(p_path) IS NOT TRUE THEN
    RAISE EXCEPTION 'Only an active assigned vendor can save this QR.' USING ERRCODE = '42501';
  END IF;

  PERFORM 1 FROM public.profiles WHERE id = auth.uid() AND role = 'vendor' AND NOT is_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Active vendor access is required.' USING ERRCODE = '42501'; END IF;
  IF NOT EXISTS (
    SELECT 1 FROM storage.objects
    WHERE bucket_id = 'stall-payment-qr' AND name = p_path AND owner_id = auth.uid()::text
      AND created_at >= v_stall.payment_qr_assignment_started_at
  ) THEN
    RAISE EXCEPTION 'Upload a new QR for the current vendor assignment before saving it.';
  END IF;
  IF p_provider IS NULL OR NOT (
    p_provider IN ('GCash', 'Maya') OR (
      p_provider ~ '^Bank: [^[:space:][:cntrl:]][^[:cntrl:]]{0,79}$' AND p_provider = btrim(p_provider)
    )
  ) OR p_recipient_name IS NULL
      OR char_length(btrim(p_recipient_name)) NOT BETWEEN 1 AND 100 THEN
    RAISE EXCEPTION 'Choose a payment provider and enter the recipient name shown in the payment app.';
  END IF;
  IF v_stall.payment_qr_path = p_path
      AND v_stall.payment_qr_provider = p_provider
      AND v_stall.payment_qr_recipient_name = btrim(p_recipient_name) THEN RETURN; END IF;
  IF v_stall.payment_qr_path IS DISTINCT FROM p_previous_path THEN
    RAISE EXCEPTION 'The payment QR changed. Refresh and try again.';
  END IF;
  IF v_stall.payment_qr_path = p_path THEN RAISE EXCEPTION 'Upload a fresh QR to change the payment details.'; END IF;
  UPDATE public.stalls SET payment_qr_path = p_path, payment_qr_provider = p_provider,
    payment_qr_recipient_name = btrim(p_recipient_name) WHERE id = p_stall_id;
END;
$$;

-- The old client must not use the former immediate-confirmation path.
REVOKE EXECUTE ON FUNCTION public.create_customer_order(bigint, jsonb, text, text, uuid)
  FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.create_customer_order(bigint, jsonb, text, text)
  FROM PUBLIC, anon, authenticated;

CREATE FUNCTION public.create_customer_order(
  p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text,
  p_client_request_id uuid, p_qr_path text, p_expected_total numeric
)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_customer uuid := auth.uid();
  v_stall public.stalls%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_item jsonb;
  v_menu_id bigint;
  v_quantity integer;
  v_price numeric;
  v_item_name text;
  v_total numeric := 0;
  v_priced_items jsonb := '[]'::jsonb;
BEGIN
  PERFORM 1 FROM public.profiles WHERE id = v_customer AND role = 'customer' AND NOT is_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'An active customer is required.' USING ERRCODE = '42501'; END IF;
  IF p_client_request_id IS NULL OR nullif(trim(p_pickup_name), '') IS NULL
    OR length(p_pickup_name) > 100 OR p_pickup_time IS NULL
    OR p_pickup_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' THEN
    RAISE EXCEPTION 'Valid pickup details and request ID are required.';
  END IF;

  -- Serialize retries without recomputing the saved price or re-notifying the vendor.
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_customer::text || p_client_request_id::text, 0));
  SELECT * INTO v_order FROM public.orders
    WHERE customer_id = v_customer AND client_request_id = p_client_request_id;
  IF FOUND THEN
    IF v_order.stall_id IS DISTINCT FROM p_stall_id
       OR v_order.pickup_name IS DISTINCT FROM trim(p_pickup_name)
       OR v_order.pickup_time IS DISTINCT FROM p_pickup_time
       OR v_order.client_request_items IS DISTINCT FROM p_items
       OR v_order.total_amount IS DISTINCT FROM p_expected_total
       OR (v_order.payment_qr_path IS NOT NULL AND v_order.payment_qr_path IS DISTINCT FROM p_qr_path) THEN
      RAISE EXCEPTION 'Request ID was already used for a different order.';
    END IF;
  ELSE
    SELECT * INTO v_stall FROM public.stalls WHERE id = p_stall_id FOR SHARE;
    IF NOT FOUND OR NOT v_stall.is_open THEN
      RAISE EXCEPTION 'This stall is currently closed. Please choose another stall.';
    END IF;
    IF p_qr_path IS NULL OR v_stall.payment_qr_path IS DISTINCT FROM p_qr_path OR NOT EXISTS (
      SELECT 1 FROM storage.objects
      WHERE bucket_id = 'stall-payment-qr' AND name = p_qr_path
        AND owner_id = v_stall.vendor_id::text AND created_at >= v_stall.payment_qr_assignment_started_at
    ) THEN
      RAISE EXCEPTION 'Payment QR unavailable or changed. Return to checkout.';
    END IF;
    PERFORM 1 FROM public.profiles WHERE id = v_stall.vendor_id AND role = 'vendor' AND NOT is_suspended FOR SHARE;
    IF NOT FOUND THEN RAISE EXCEPTION 'Payment QR unavailable. The stall has no active vendor.'; END IF;

    IF jsonb_typeof(p_items) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Invalid order items.'; END IF;
    IF jsonb_array_length(p_items) NOT BETWEEN 1 AND 50 THEN RAISE EXCEPTION 'Invalid order items.'; END IF;
    FOR v_item IN SELECT value FROM jsonb_array_elements(p_items) ORDER BY (value->>'menu_item_id')::bigint LOOP
      IF jsonb_typeof(v_item) <> 'object' OR v_item->>'menu_item_id' IS NULL OR v_item->>'quantity' IS NULL THEN
        RAISE EXCEPTION 'Invalid item format.';
      END IF;
      v_menu_id := (v_item->>'menu_item_id')::bigint;
      v_quantity := (v_item->>'quantity')::integer;
      IF v_quantity NOT BETWEEN 1 AND 99 THEN RAISE EXCEPTION 'Invalid quantity.'; END IF;
      SELECT price, name INTO v_price, v_item_name FROM public.menu_items
        WHERE id = v_menu_id AND stall_id = p_stall_id AND is_available FOR SHARE;
      IF NOT FOUND THEN RAISE EXCEPTION 'Item unavailable or belongs to another stall.'; END IF;
      v_priced_items := v_priced_items || jsonb_build_array(jsonb_build_object(
        'id', v_menu_id, 'quantity', v_quantity, 'price', v_price, 'name', v_item_name));
      v_total := v_total + v_price * v_quantity;
    END LOOP;
    IF v_total <= 0 OR v_total IS DISTINCT FROM p_expected_total THEN
      RAISE EXCEPTION 'Order total changed. Review the current menu prices before continuing.';
    END IF;
    INSERT INTO public.orders (customer_id, stall_id, total_amount, payment_method, payment_status,
      order_status, pickup_name, pickup_time, client_request_id, client_request_items,
      payment_qr_path, payment_qr_provider, payment_qr_recipient_name, payment_stall_name, payment_vendor_id,
      payment_assignment_started_at, payment_review_attempt)
    VALUES (v_customer, p_stall_id, v_total, 'qrph', 'pending', 'pending_payment',
      trim(p_pickup_name), p_pickup_time, p_client_request_id, p_items, p_qr_path,
      v_stall.payment_qr_provider, v_stall.payment_qr_recipient_name, v_stall.name, v_stall.vendor_id,
      v_stall.payment_qr_assignment_started_at, 0)
    RETURNING * INTO v_order;
    INSERT INTO public.order_items (order_id, stall_id, menu_item_id, quantity, unit_price, item_name)
    SELECT v_order.id, p_stall_id, id, quantity, price, name
      FROM jsonb_to_recordset(v_priced_items) AS items(id bigint, quantity integer, price numeric, name text);
  END IF;

  RETURN jsonb_build_object('id', v_order.id, 'stall_id', v_order.stall_id,
    'total_amount', v_order.total_amount, 'payment_status', v_order.payment_status, 'order_status', v_order.order_status,
    'pickup_name', v_order.pickup_name, 'pickup_time', v_order.pickup_time, 'client_request_id', v_order.client_request_id,
    'payment_qr_path', v_order.payment_qr_path, 'payment_qr_provider', v_order.payment_qr_provider,
    'payment_qr_recipient_name', v_order.payment_qr_recipient_name, 'payment_stall_name', v_order.payment_stall_name,
    'payment_vendor_id', v_order.payment_vendor_id, 'payment_assignment_started_at', v_order.payment_assignment_started_at);
END;
$$;

CREATE FUNCTION public.submit_qr_payment(p_order_id bigint)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_needs_reconciliation boolean;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND customer_id = auth.uid() FOR UPDATE;
  IF NOT FOUND OR v_order.payment_qr_path IS NULL THEN
    RAISE EXCEPTION 'Payment order unavailable.' USING ERRCODE = '42501';
  END IF;
  PERFORM 1 FROM public.profiles WHERE id = auth.uid() AND role = 'customer' AND NOT is_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'An active customer is required.' USING ERRCODE = '42501'; END IF;

  -- Replays, including after rejection or fulfillment, return the current order without a new notice.
  IF v_order.order_status = 'pending_payment' AND v_order.payment_status = 'pending'
     AND v_order.payment_review_attempt = 0 THEN
    UPDATE public.orders SET payment_status = 'submitted', payment_review_attempt = 1
      WHERE id = v_order.id RETURNING * INTO v_order;
    -- A changed stall assignment cannot redirect the claim to another payee.
    INSERT INTO public.notifications (user_id, order_id, message)
      SELECT p.id, v_order.id, format(
        'Payment verification requested for SEC-%s. Pickup: %s. Total: PHP %s. Recipient: %s (%s).',
        v_order.id, v_order.pickup_name, v_order.total_amount, v_order.payment_qr_recipient_name, v_order.payment_qr_provider)
      FROM public.profiles p WHERE p.id = v_order.payment_vendor_id FOR KEY SHARE OF p;
  END IF;
  SELECT NOT EXISTS (
    SELECT 1 FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
    WHERE s.id = v_order.stall_id AND s.vendor_id = v_order.payment_vendor_id
      AND s.payment_qr_assignment_started_at = v_order.payment_assignment_started_at
      AND p.role = 'vendor' AND NOT p.is_suspended
  ) INTO v_needs_reconciliation;

  RETURN jsonb_build_object('id', v_order.id, 'total_amount', v_order.total_amount,
    'payment_status', v_order.payment_status, 'order_status', v_order.order_status,
    'pickup_name', v_order.pickup_name, 'pickup_time', v_order.pickup_time,
    'payment_stall_name', v_order.payment_stall_name, 'needs_reconciliation', v_needs_reconciliation);
END;
$$;

CREATE FUNCTION public.review_qr_payment(p_order_id bigint, p_attempt integer, p_decision text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_order public.orders%ROWTYPE;
BEGIN
  IF p_decision IS NULL OR p_decision NOT IN ('verified', 'failed') THEN RAISE EXCEPTION 'Invalid payment decision.'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment request unavailable.' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
    WHERE s.id = v_order.stall_id AND p.id = auth.uid() AND p.role = 'vendor' AND NOT p.is_suspended
      AND s.vendor_id = v_order.payment_vendor_id
      AND s.payment_qr_assignment_started_at = v_order.payment_assignment_started_at
    FOR SHARE OF s, p;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment request unavailable.' USING ERRCODE = '42501'; END IF;
  IF v_order.payment_qr_path IS NULL OR v_order.payment_review_attempt IS DISTINCT FROM p_attempt
    OR v_order.payment_status <> 'submitted' OR v_order.order_status <> 'pending_payment' THEN
    RAISE EXCEPTION 'This payment request has changed. Refresh to see its current status.' USING ERRCODE = '40001';
  END IF;

  UPDATE public.orders SET payment_status = p_decision,
    order_status = CASE WHEN p_decision = 'verified' THEN 'confirmed' ELSE 'pending_payment' END
    WHERE id = v_order.id;
  INSERT INTO public.notifications (user_id, order_id, message)
  VALUES (v_order.customer_id, v_order.id, CASE WHEN p_decision = 'verified'
    THEN format('Payment confirmed for SEC-%s. Your order is in the preparation queue.', v_order.id)
    ELSE format('Payment for SEC-%s could not be verified. Request another check in Order Details without paying again.', v_order.id) END);
END;
$$;

CREATE FUNCTION public.request_qr_payment_recheck(p_order_id bigint, p_attempt integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  v_order public.orders%ROWTYPE;
  v_vendor uuid;
BEGIN
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND customer_id = auth.uid() FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment request unavailable.' USING ERRCODE = '42501'; END IF;
  PERFORM 1 FROM public.profiles WHERE id = auth.uid() AND role = 'customer' AND NOT is_suspended FOR SHARE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Payment request unavailable.' USING ERRCODE = '42501'; END IF;
  IF v_order.payment_qr_path IS NULL OR v_order.payment_review_attempt IS DISTINCT FROM p_attempt
    OR v_order.payment_status <> 'failed' OR v_order.order_status <> 'pending_payment' THEN
    RAISE EXCEPTION 'This payment request has changed. Refresh to see its current status.' USING ERRCODE = '40001';
  END IF;
  SELECT p.id INTO v_vendor FROM public.stalls s JOIN public.profiles p ON p.id = s.vendor_id
    WHERE s.id = v_order.stall_id AND p.role = 'vendor' AND NOT p.is_suspended
      AND s.vendor_id = v_order.payment_vendor_id
      AND s.payment_qr_assignment_started_at = v_order.payment_assignment_started_at FOR SHARE OF s, p;
  IF NOT FOUND THEN RAISE EXCEPTION 'The original recipient cannot review this payment in the app. Contact the stall to resolve it before paying again.'; END IF;
  UPDATE public.orders SET payment_status = 'submitted', payment_review_attempt = payment_review_attempt + 1
    WHERE id = v_order.id;
  INSERT INTO public.notifications (user_id, order_id, message)
  VALUES (v_vendor, v_order.id, format('Another payment check requested for SEC-%s. Pickup: %s. Total: PHP %s. Recipient: %s (%s).',
    v_order.id, v_order.pickup_name, v_order.total_amount, v_order.payment_qr_recipient_name, v_order.payment_qr_provider));
END;
$$;

-- Both helpers can be evaluated for anon by the restrictive policies and return no access without auth.uid().
REVOKE EXECUTE ON FUNCTION public.may_manage_payment_qr(text), public.may_read_payment_qr(text, text, timestamptz) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.may_manage_payment_qr(text), public.may_read_payment_qr(text, text, timestamptz)
  TO anon, authenticated, service_role;
REVOKE EXECUTE ON FUNCTION public.set_stall_payment_qr(bigint, text, text, text, text),
  public.create_customer_order(bigint, jsonb, text, text, uuid, text, numeric),
  public.submit_qr_payment(bigint), public.review_qr_payment(bigint, integer, text),
  public.request_qr_payment_recheck(bigint, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.set_stall_payment_qr(bigint, text, text, text, text),
  public.create_customer_order(bigint, jsonb, text, text, uuid, text, numeric),
  public.submit_qr_payment(bigint), public.review_qr_payment(bigint, integer, text),
  public.request_qr_payment_recheck(bigint, integer)
  TO authenticated;

-- get_stall_queue_counts already counts only confirmed and preparing orders.
COMMIT;
