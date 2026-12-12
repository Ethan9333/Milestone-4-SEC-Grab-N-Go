-- SEC Grab-N-Go hardened staging schema. Review draft. Await explicit approval before running.

-- Source metadata only. Requires the Supabase-managed auth schema and standard API roles.

BEGIN;

SET LOCAL search_path = public, extensions;

DO $preflight$
BEGIN
  IF current_user <> 'postgres' THEN
    RAISE EXCEPTION 'Use the postgres SQL Editor role for the reviewed staging project.';
  END IF;
  IF current_setting('server_version_num')::int < 170000 THEN
    RAISE EXCEPTION 'PostgreSQL 17 or newer is required to preserve the exported privileges.';
  END IF;
  IF to_regclass('auth.users') IS NULL OR to_regprocedure('auth.uid()') IS NULL THEN
    RAISE EXCEPTION 'Supabase Auth prerequisites are missing.';
  END IF;
  IF (SELECT count(*) FROM pg_catalog.pg_roles
      WHERE rolname IN ('anon', 'authenticated') AND NOT rolsuper AND NOT rolbypassrls) <> 2
     OR EXISTS (
       SELECT 1 FROM pg_catalog.pg_auth_members AS m
       JOIN pg_catalog.pg_roles AS r ON r.oid = m.member
       WHERE r.rolname IN ('anon', 'authenticated')
     ) THEN
    RAISE EXCEPTION 'Staging API role attributes or memberships differ from the reviewed preflight.';
  END IF;
END;
$preflight$;

-- Application tables and their identity sequences.

CREATE TABLE "public"."menu_items" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."menu_items_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "stall_id" bigint NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "price" numeric(10,2) NOT NULL,
  "is_available" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "public"."notifications" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."notifications_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "user_id" uuid NOT NULL,
  "order_id" bigint,
  "message" text NOT NULL,
  "is_read" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "public"."order_items" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."order_items_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "order_id" bigint NOT NULL,
  "stall_id" bigint NOT NULL,
  "menu_item_id" bigint NOT NULL,
  "quantity" integer NOT NULL,
  "unit_price" numeric(10,2) NOT NULL
);

CREATE TABLE "public"."orders" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."orders_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "customer_id" uuid NOT NULL,
  "stall_id" bigint NOT NULL,
  "total_amount" numeric(10,2) NOT NULL,
  "payment_method" text DEFAULT 'qrph'::text NOT NULL,
  "payment_status" text DEFAULT 'pending'::text NOT NULL,
  "order_status" text DEFAULT 'pending_payment'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "pickup_name" text,
  "pickup_time" text,
  "client_request_id" uuid,
  "client_request_items" jsonb
);

CREATE TABLE "public"."profiles" (
  "id" uuid NOT NULL,
  "full_name" text NOT NULL,
  "role" text DEFAULT 'customer'::text NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "is_suspended" boolean DEFAULT false NOT NULL
);

CREATE TABLE "public"."stalls" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."stalls_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "name" text NOT NULL,
  "description" text,
  "vendor_id" uuid,
  "is_open" boolean DEFAULT true NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "public"."vendor_applications" (
  "id" bigint GENERATED ALWAYS AS IDENTITY (SEQUENCE NAME "public"."vendor_applications_id_seq" START WITH 1 INCREMENT BY 1 MINVALUE 1 MAXVALUE 9223372036854775807 CACHE 1 NO CYCLE) NOT NULL,
  "applicant_id" uuid,
  "applicant_name" text NOT NULL,
  "applicant_email" text NOT NULL,
  "requested_stall_name" text NOT NULL,
  "stall_description" text,
  "status" text DEFAULT 'pending'::text NOT NULL,
  "admin_notes" text,
  "reviewed_by" uuid,
  "reviewed_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

-- Primary keys, unique and check constraints, followed by foreign keys.

ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_id_stall_id_key" UNIQUE (id, stall_id);

ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_price_check" CHECK ((price >= (0)::numeric));

ALTER TABLE "public"."notifications" ADD CONSTRAINT "notifications_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."order_items" ADD CONSTRAINT "order_items_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."order_items" ADD CONSTRAINT "order_items_quantity_check" CHECK ((quantity > 0));

ALTER TABLE "public"."order_items" ADD CONSTRAINT "order_items_unit_price_check" CHECK ((unit_price >= (0)::numeric));

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_id_stall_id_key" UNIQUE (id, stall_id);

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_order_status_check" CHECK ((order_status = ANY (ARRAY['pending_payment'::text, 'confirmed'::text, 'preparing'::text, 'ready'::text, 'completed'::text, 'cancelled'::text])));

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_payment_method_check" CHECK ((payment_method = 'qrph'::text));

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_payment_status_check" CHECK ((payment_status = ANY (ARRAY['pending'::text, 'submitted'::text, 'verified'::text, 'failed'::text])));

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_total_amount_check" CHECK ((total_amount >= (0)::numeric));

ALTER TABLE "public"."profiles" ADD CONSTRAINT "profiles_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."profiles" ADD CONSTRAINT "profiles_role_check" CHECK ((role = ANY (ARRAY['customer'::text, 'vendor'::text, 'admin'::text])));

ALTER TABLE "public"."stalls" ADD CONSTRAINT "stalls_name_key" UNIQUE (name);

ALTER TABLE "public"."stalls" ADD CONSTRAINT "stalls_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."vendor_applications" ADD CONSTRAINT "vendor_applications_pkey" PRIMARY KEY (id);

ALTER TABLE "public"."vendor_applications" ADD CONSTRAINT "vendor_applications_status_check" CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'rejected'::text])));

ALTER TABLE "public"."menu_items" ADD CONSTRAINT "menu_items_stall_id_fkey" FOREIGN KEY (stall_id) REFERENCES stalls(id) ON DELETE CASCADE;

ALTER TABLE "public"."notifications" ADD CONSTRAINT "notifications_order_id_fkey" FOREIGN KEY (order_id) REFERENCES orders(id);

ALTER TABLE "public"."notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY (user_id) REFERENCES profiles(id) ON DELETE CASCADE;

ALTER TABLE "public"."order_items" ADD CONSTRAINT "order_items_menu_item_id_stall_id_fkey" FOREIGN KEY (menu_item_id, stall_id) REFERENCES menu_items(id, stall_id);

ALTER TABLE "public"."order_items" ADD CONSTRAINT "order_items_order_id_stall_id_fkey" FOREIGN KEY (order_id, stall_id) REFERENCES orders(id, stall_id) ON DELETE CASCADE;

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_customer_id_fkey" FOREIGN KEY (customer_id) REFERENCES profiles(id);

ALTER TABLE "public"."orders" ADD CONSTRAINT "orders_stall_id_fkey" FOREIGN KEY (stall_id) REFERENCES stalls(id);

ALTER TABLE "public"."profiles" ADD CONSTRAINT "profiles_id_fkey" FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

ALTER TABLE "public"."stalls" ADD CONSTRAINT "stalls_vendor_id_fkey" FOREIGN KEY (vendor_id) REFERENCES profiles(id);

ALTER TABLE "public"."vendor_applications" ADD CONSTRAINT "vendor_applications_applicant_id_fkey" FOREIGN KEY (applicant_id) REFERENCES auth.users(id) ON DELETE SET NULL;

ALTER TABLE "public"."vendor_applications" ADD CONSTRAINT "vendor_applications_reviewed_by_fkey" FOREIGN KEY (reviewed_by) REFERENCES auth.users(id) ON DELETE SET NULL;

-- Standalone indexes. Constraint-owned indexes are created with their constraints.

CREATE UNIQUE INDEX orders_customer_request_unique ON public.orders USING btree (customer_id, client_request_id) WHERE (client_request_id IS NOT NULL);

CREATE UNIQUE INDEX vendor_applications_one_pending_per_applicant ON public.vendor_applications USING btree (applicant_id) WHERE ((status = 'pending'::text) AND (applicant_id IS NOT NULL));

-- Functions from the export. Plain CREATE stops if a signature already exists.

CREATE FUNCTION public.admin_get_system_overview()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    -- Only active administrators may view statistics
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.is_suspended IS FALSE
    ) THEN
        RAISE EXCEPTION
            'Only active administrators can view system statistics.'
            USING ERRCODE = '42501';
    END IF;

    RETURN jsonb_build_object(

        'total_users', (
            SELECT COUNT(*)
            FROM public.profiles
        ),

        'total_customers', (
            SELECT COUNT(*)
            FROM public.profiles
            WHERE role = 'customer'
        ),

        'total_vendors', (
            SELECT COUNT(*)
            FROM public.profiles
            WHERE role = 'vendor'
        ),

        'suspended_accounts', (
            SELECT COUNT(*)
            FROM public.profiles
            WHERE is_suspended = true
        ),

        'total_stalls', (
            SELECT COUNT(*)
            FROM public.stalls
        ),

        'open_stalls', (
            SELECT COUNT(*)
            FROM public.stalls
            WHERE is_open = true
        ),

        'closed_stalls', (
            SELECT COUNT(*)
            FROM public.stalls
            WHERE is_open = false
        ),

        'pending_applications', (
            SELECT COUNT(*)
            FROM public.vendor_applications
            WHERE status = 'pending'
        ),

        'total_orders', (
            SELECT COUNT(*)
            FROM public.orders
        ),

        'completed_orders', (
            SELECT COUNT(*)
            FROM public.orders
            WHERE LOWER(order_status) = 'completed'
        )

    );
END;
$function$;

CREATE FUNCTION public.admin_list_stalls()
 RETURNS TABLE(stall_id bigint, stall_name text, stall_description text, assigned_vendor_id uuid, assigned_vendor_name text, is_open boolean, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    -- Allow only active administrators
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.is_suspended IS FALSE
    ) THEN
        RAISE EXCEPTION
            'Only active administrators can view stall management data.'
            USING ERRCODE = '42501';
    END IF;

    -- Return registered stalls and assigned vendors
    RETURN QUERY
    SELECT
        s.id,
        s.name,
        s.description,
        s.vendor_id,
        p.full_name,
        s.is_open,
        s.created_at
    FROM public.stalls AS s
    LEFT JOIN public.profiles AS p
        ON p.id = s.vendor_id
    ORDER BY s.id;
END;
$function$;

CREATE FUNCTION public.admin_list_users()
 RETURNS TABLE(user_id uuid, full_name text, account_role text, is_suspended boolean, created_at timestamp with time zone)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN

  -- Only active administrators can retrieve user accounts
  IF auth.uid() IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'admin'
      AND p.is_suspended = false
  ) THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;

  -- Retrieve registered customers and vendors
  RETURN QUERY
  SELECT
    p.id,
    p.full_name::text,
    p.role::text,
    p.is_suspended,
    p.created_at
  FROM public.profiles p
  WHERE p.role IN ('customer', 'vendor')
  ORDER BY p.created_at DESC;

END;
$function$;

CREATE FUNCTION public.admin_set_stall_status(p_stall_id bigint, p_is_open boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
    -- Only active administrators can change stall status
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.is_suspended IS FALSE
    ) THEN
        RAISE EXCEPTION
            'Only active administrators can manage stall status.'
            USING ERRCODE = '42501';
    END IF;

    -- Validate stall ID
    IF p_stall_id IS NULL OR p_stall_id <= 0 THEN
        RAISE EXCEPTION 'Invalid stall ID.';
    END IF;

    -- Validate requested status
    IF p_is_open IS NULL THEN
        RAISE EXCEPTION 'Stall status is required.';
    END IF;

    -- Update the stall's status
    UPDATE public.stalls
    SET is_open = p_is_open
    WHERE id = p_stall_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Stall not found.';
    END IF;

    RETURN true;
END;
$function$;

CREATE FUNCTION public.admin_update_stall_description(p_stall_id bigint, p_description text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_description text;
BEGIN
    -- Only active administrators can edit stalls
    IF NOT EXISTS (
        SELECT 1
        FROM public.profiles AS p
        WHERE p.id = auth.uid()
          AND p.role = 'admin'
          AND p.is_suspended IS FALSE
    ) THEN
        RAISE EXCEPTION
            'Only active administrators can edit stalls.'
            USING ERRCODE = '42501';
    END IF;

    -- Validate stall ID
    IF p_stall_id IS NULL OR p_stall_id <= 0 THEN
        RAISE EXCEPTION 'Invalid stall ID.';
    END IF;

    -- Clean and validate description
    v_description := NULLIF(
        BTRIM(COALESCE(p_description, '')),
        ''
    );

    IF LENGTH(COALESCE(v_description, '')) > 500 THEN
        RAISE EXCEPTION
            'Description cannot exceed 500 characters.';
    END IF;

    -- Update the requested stall
    UPDATE public.stalls
    SET description = v_description
    WHERE id = p_stall_id;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Stall not found.';
    END IF;

    RETURN true;
END;
$function$;

CREATE FUNCTION public.check_order_account_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
BEGIN
  v_user_id := auth.uid();

  -- Protect orders created by authenticated users
  IF v_user_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = v_user_id
      AND p.is_suspended = false
  ) THEN
    RAISE EXCEPTION
      'Your account is suspended or unavailable.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;
END;
$function$;

CREATE FUNCTION public.check_vendor_application_account_status()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN

  -- Require an authenticated applicant
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'Please log in first.'
      USING ERRCODE = '42501';
  END IF;

  -- Ensure the applicant is submitting
  -- an application for their own account
  IF NEW.applicant_id IS DISTINCT FROM auth.uid() THEN
    RAISE EXCEPTION 'Invalid applicant account.'
      USING ERRCODE = '42501';
  END IF;

  -- Only active customers can apply
  IF NOT EXISTS (
    SELECT 1
    FROM public.profiles p
    WHERE p.id = auth.uid()
      AND p.role = 'customer'
      AND p.is_suspended = false
  ) THEN
    RAISE EXCEPTION
      'Only active customer accounts can submit vendor applications.'
      USING ERRCODE = '42501';
  END IF;

  RETURN NEW;

END;
$function$;

CREATE FUNCTION public.create_customer_order(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
v_customer_id uuid;
v_order_id bigint;
v_total numeric := 0;
v_item jsonb;
v_menu_id bigint;
v_quantity integer;
v_price numeric;
BEGIN
v_customer_id := auth.uid();

IF v_customer_id IS NULL THEN
RAISE EXCEPTION 'You must be logged in.';
END IF;

IF p_pickup_name IS NULL
OR length(trim(p_pickup_name)) = 0
OR length(p_pickup_name) > 100
OR p_pickup_time IS NULL
OR length(trim(p_pickup_time)) = 0
OR length(p_pickup_time) > 100 THEN
RAISE EXCEPTION 'Valid pickup details are required.';
END IF;

IF NOT EXISTS (
SELECT 1
FROM public.stalls
WHERE id = p_stall_id
) THEN
RAISE EXCEPTION 'Invalid stall.';
END IF;

IF p_items IS NULL
OR jsonb_typeof(p_items) <> 'array'
OR jsonb_array_length(p_items) = 0
OR jsonb_array_length(p_items) > 50 THEN
RAISE EXCEPTION 'Invalid order items.';
END IF;

FOR v_item IN
SELECT value
FROM jsonb_array_elements(p_items)
LOOP
IF jsonb_typeof(v_item) <> 'object'
OR (v_item->>'menu_item_id') IS NULL
OR (v_item->>'quantity') IS NULL THEN
RAISE EXCEPTION 'Invalid item format.';
END IF;

v_menu_id := (v_item->>'menu_item_id')::bigint;
v_quantity := (v_item->>'quantity')::integer;

IF v_quantity < 1 OR v_quantity > 99 THEN
RAISE EXCEPTION 'Invalid quantity.';
END IF;

SELECT price
INTO v_price
FROM public.menu_items
WHERE id = v_menu_id
AND stall_id = p_stall_id
AND is_available = true;

IF NOT FOUND THEN
RAISE EXCEPTION
'Item unavailable or belongs to another stall.';
END IF;

v_total := v_total + (v_price * v_quantity);
END LOOP;

INSERT INTO public.orders (
customer_id,
stall_id,
total_amount,
payment_method,
payment_status,
order_status,
pickup_name,
pickup_time
)
VALUES (
v_customer_id,
p_stall_id,
v_total,
'qrph',
'submitted',
'confirmed',
trim(p_pickup_name),
trim(p_pickup_time)
)
RETURNING id INTO v_order_id;

FOR v_item IN
SELECT value
FROM jsonb_array_elements(p_items)
LOOP
v_menu_id := (v_item->>'menu_item_id')::bigint;
v_quantity := (v_item->>'quantity')::integer;

SELECT price
INTO v_price
FROM public.menu_items
WHERE id = v_menu_id
AND stall_id = p_stall_id
AND is_available = true;

INSERT INTO public.order_items (
order_id,
stall_id,
menu_item_id,
quantity,
unit_price
)
VALUES (
v_order_id,
p_stall_id,
v_menu_id,
v_quantity,
v_price
);
END LOOP;

RETURN v_order_id;
END;
$function$;

CREATE FUNCTION public.create_customer_order(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text, p_client_request_id uuid)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_customer_id uuid;
  v_order_id bigint;
  v_existing record;
  v_total numeric := 0;
  v_item jsonb;
  v_menu_id bigint;
  v_quantity integer;
  v_price numeric;
BEGIN

  v_customer_id := auth.uid();

  IF v_customer_id IS NULL THEN
    RAISE EXCEPTION 'You must be logged in.';
  END IF;

  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Order request ID is required.';
  END IF;

  IF p_pickup_name IS NULL
    OR length(trim(p_pickup_name)) = 0
    OR length(p_pickup_name) > 100
    OR p_pickup_time IS NULL
    OR length(trim(p_pickup_time)) = 0
    OR length(p_pickup_time) > 100 THEN
    RAISE EXCEPTION 'Valid pickup details are required.';
  END IF;

  IF p_items IS NULL
    OR jsonb_typeof(p_items) <> 'array'
    OR jsonb_array_length(p_items) = 0
    OR jsonb_array_length(p_items) > 50 THEN
    RAISE EXCEPTION 'Invalid order items.';
  END IF;

  -- Check whether this customer already submitted
  -- the same request.
  SELECT *
  INTO v_existing
  FROM public.orders
  WHERE customer_id = v_customer_id
    AND client_request_id = p_client_request_id;

  IF FOUND THEN

    IF v_existing.stall_id IS DISTINCT FROM p_stall_id
      OR v_existing.pickup_name IS DISTINCT FROM trim(p_pickup_name)
      OR v_existing.pickup_time IS DISTINCT FROM trim(p_pickup_time)
      OR v_existing.client_request_items IS DISTINCT FROM p_items THEN
      RAISE EXCEPTION
        'Request ID was already used for a different order.';
    END IF;

    RETURN v_existing.id;

  END IF;

  -- Validate the stall
  IF NOT EXISTS (
    SELECT 1
    FROM public.stalls
    WHERE id = p_stall_id
  ) THEN
    RAISE EXCEPTION 'Invalid stall.';
  END IF;

  -- Validate items and calculate total
  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_items)
  LOOP

    IF jsonb_typeof(v_item) <> 'object'
      OR (v_item->>'menu_item_id') IS NULL
      OR (v_item->>'quantity') IS NULL THEN
      RAISE EXCEPTION 'Invalid item format.';
    END IF;

    v_menu_id := (v_item->>'menu_item_id')::bigint;
    v_quantity := (v_item->>'quantity')::integer;

    IF v_quantity < 1 OR v_quantity > 99 THEN
      RAISE EXCEPTION 'Invalid quantity.';
    END IF;

    SELECT price
    INTO v_price
    FROM public.menu_items
    WHERE id = v_menu_id
      AND stall_id = p_stall_id
      AND is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Item unavailable or belongs to another stall.';
    END IF;

    v_total := v_total + (v_price * v_quantity);

  END LOOP;

  -- Create the order only if this request
  -- has not already been saved.
  INSERT INTO public.orders (
    customer_id,
    stall_id,
    total_amount,
    payment_method,
    payment_status,
    order_status,
    pickup_name,
    pickup_time,
    client_request_id,
    client_request_items
  )
  VALUES (
    v_customer_id,
    p_stall_id,
    v_total,
    'qrph',
    'submitted',
    'confirmed',
    trim(p_pickup_name),
    trim(p_pickup_time),
    p_client_request_id,
    p_items
  )
  ON CONFLICT (customer_id, client_request_id)
    WHERE client_request_id IS NOT NULL
  DO NOTHING
  RETURNING id INTO v_order_id;

  -- Handle a concurrent request that was saved
  -- before this attempt could insert its row.
  IF v_order_id IS NULL THEN

    SELECT *
    INTO v_existing
    FROM public.orders
    WHERE customer_id = v_customer_id
      AND client_request_id = p_client_request_id;

    IF NOT FOUND THEN
      RAISE EXCEPTION
        'Unable to resolve duplicate order request.';
    END IF;

    IF v_existing.stall_id IS DISTINCT FROM p_stall_id
      OR v_existing.pickup_name IS DISTINCT FROM trim(p_pickup_name)
      OR v_existing.pickup_time IS DISTINCT FROM trim(p_pickup_time)
      OR v_existing.client_request_items IS DISTINCT FROM p_items THEN
      RAISE EXCEPTION
        'Request ID was already used for a different order.';
    END IF;

    RETURN v_existing.id;

  END IF;

  -- Save the order items
  FOR v_item IN
    SELECT value
    FROM jsonb_array_elements(p_items)
  LOOP

    v_menu_id := (v_item->>'menu_item_id')::bigint;
    v_quantity := (v_item->>'quantity')::integer;

    SELECT price
    INTO v_price
    FROM public.menu_items
    WHERE id = v_menu_id
      AND stall_id = p_stall_id
      AND is_available = true;

    INSERT INTO public.order_items (
      order_id,
      stall_id,
      menu_item_id,
      quantity,
      unit_price
    )
    VALUES (
      v_order_id,
      p_stall_id,
      v_menu_id,
      v_quantity,
      v_price
    );

  END LOOP;

  RETURN v_order_id;

END;
$function$;

CREATE FUNCTION public.get_stall_queue_counts()
 RETURNS TABLE(stall_name text, queue_count bigint)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
  SELECT
    s.name::text AS stall_name,
    COUNT(o.id) AS queue_count
  FROM public.stalls s
  LEFT JOIN public.orders o
    ON o.stall_id = s.id
    AND o.order_status IN ('confirmed', 'preparing')
  GROUP BY s.id, s.name;
$function$;

CREATE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
begin
  insert into public.profiles (
    id,
    full_name,
    role
  )
  values (
    new.id,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      'Customer'
    ),
    'customer'
  );

  return new;
end;
$function$;

CREATE FUNCTION public.notify_order_status_change()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
BEGIN
  IF NEW.order_status IN ('preparing', 'ready', 'completed') THEN
    INSERT INTO public.notifications (
      user_id,
      order_id,
      message,
      is_read
    )
    VALUES (
      NEW.customer_id,
      NEW.id,
      CASE NEW.order_status
        WHEN 'preparing' THEN 'Your order is being prepared.'
        WHEN 'ready' THEN 'Your order is ready for pickup!'
        WHEN 'completed' THEN 'Your order has been completed.'
      END,
      false
    );
  END IF;

  RETURN NEW;
END;
$function$;

CREATE FUNCTION public.prevent_closed_stall_orders()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
    v_is_open boolean;
BEGIN
    -- Check and lock the stall record during order creation
    SELECT s.is_open
    INTO v_is_open
    FROM public.stalls AS s
    WHERE s.id = NEW.stall_id
    FOR SHARE;

    IF NOT FOUND THEN
        RAISE EXCEPTION 'Invalid stall.';
    END IF;

    -- Reject orders when the stall is closed
    IF v_is_open IS NOT TRUE THEN
        RAISE EXCEPTION
            'This stall is currently closed. Please choose another stall.';
    END IF;

    RETURN NEW;
END;
$function$;

CREATE FUNCTION public.review_vendor_application(p_application_id bigint, p_decision text, p_admin_notes text DEFAULT NULL::text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_application public.vendor_applications%ROWTYPE;
  v_applicant_role text;
BEGIN
  v_admin_id := auth.uid();

  -- Verify administrator permissions
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_admin_id
      AND role = 'admin'
      AND is_suspended IS FALSE
  ) THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;

  -- Validate decision
  IF p_decision IS NULL
     OR p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid application decision.';
  END IF;

  IF length(coalesce(p_admin_notes, '')) > 500 THEN
    RAISE EXCEPTION 'Admin notes cannot exceed 500 characters.';
  END IF;

  -- Lock the application during review
  SELECT *
  INTO v_application
  FROM public.vendor_applications
  WHERE id = p_application_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;

  IF v_application.status <> 'pending' THEN
    RAISE EXCEPTION 'Application has already been reviewed.';
  END IF;

  IF p_decision = 'approved' THEN

    IF v_application.applicant_id IS NULL THEN
      RAISE EXCEPTION 'Applicant account no longer exists.';
    END IF;

    -- Verify the applicant is still a customer
    SELECT role
    INTO v_applicant_role
    FROM public.profiles
    WHERE id = v_application.applicant_id
    FOR UPDATE;

    IF NOT FOUND OR v_applicant_role <> 'customer' THEN
      RAISE EXCEPTION 'Applicant is no longer eligible.';
    END IF;

    -- Prevent assigning multiple stalls to one vendor
    IF EXISTS (
      SELECT 1
      FROM public.stalls
      WHERE vendor_id = v_application.applicant_id
    ) THEN
      RAISE EXCEPTION 'Applicant already owns a stall.';
    END IF;

    -- Serialize approvals requesting the same stall name
    PERFORM pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtext(
        lower(trim(v_application.requested_stall_name))
      )
    );

    -- Prevent duplicate stall names
    IF EXISTS (
      SELECT 1
      FROM public.stalls
      WHERE lower(trim(name)) =
        lower(trim(v_application.requested_stall_name))
    ) THEN
      RAISE EXCEPTION 'A stall with this name already exists.';
    END IF;

    -- Create the stall
    INSERT INTO public.stalls (
      name,
      description,
      vendor_id
    )
    VALUES (
      trim(v_application.requested_stall_name),
      v_application.stall_description,
      v_application.applicant_id
    );

    -- Promote applicant to vendor
    UPDATE public.profiles
    SET role = 'vendor'
    WHERE id = v_application.applicant_id;

  END IF;

  -- Record the administrator's decision
  UPDATE public.vendor_applications
  SET
    status = p_decision,
    admin_notes = nullif(trim(p_admin_notes), ''),
    reviewed_by = v_admin_id,
    reviewed_at = now()
  WHERE id = p_application_id;

  RETURN p_decision;
END;
$function$;

CREATE FUNCTION public.set_account_suspension(p_user_id uuid, p_suspend boolean)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_admin_id uuid;
  v_target_role text;
BEGIN

  -- Identify the logged-in administrator
  v_admin_id := auth.uid();

  -- Verify that the administrator is authorized
  IF v_admin_id IS NULL OR NOT EXISTS (
    SELECT 1
    FROM public.profiles
    WHERE id = v_admin_id
      AND role = 'admin'
      AND is_suspended = false
  ) THEN
    RAISE EXCEPTION 'Administrator access required.';
  END IF;

  -- Validate the request
  IF p_user_id IS NULL OR p_suspend IS NULL THEN
    RAISE EXCEPTION 'Invalid suspension request.';
  END IF;

  -- Prevent administrators from modifying themselves
  IF p_user_id = v_admin_id THEN
    RAISE EXCEPTION 'You cannot suspend your own account.';
  END IF;

  -- Lock and retrieve the target account
  SELECT role
  INTO v_target_role
  FROM public.profiles
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'User account not found.';
  END IF;

  -- Protect administrator accounts
  IF v_target_role = 'admin' THEN
    RAISE EXCEPTION
      'Administrator accounts cannot be suspended here.';
  END IF;

  -- Update the account suspension status
  UPDATE public.profiles
  SET is_suspended = p_suspend
  WHERE id = p_user_id;

  RETURN p_suspend;

END;
$function$;

CREATE FUNCTION public.submit_vendor_application(p_stall_name text, p_stall_description text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
DECLARE
  v_user_id uuid;
  v_name text;
  v_email text;
  v_role text;
  v_application_id bigint;
BEGIN
  v_user_id := auth.uid();

  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Please log in first.';
  END IF;

  -- Get verified account details from the database
  SELECT p.full_name, u.email, p.role
  INTO v_name, v_email, v_role
  FROM public.profiles p
  JOIN auth.users u ON u.id = p.id
  WHERE p.id = v_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Account profile not found.';
  END IF;

  IF v_role <> 'customer' THEN
    RAISE EXCEPTION
      'Only customer accounts can apply to become vendors.';
  END IF;

  -- Validate requested stall name
  IF p_stall_name IS NULL
    OR length(trim(p_stall_name)) < 2
    OR length(trim(p_stall_name)) > 100 THEN
    RAISE EXCEPTION
      'Stall name must contain 2 to 100 characters.';
  END IF;

  IF length(coalesce(p_stall_description, '')) > 500 THEN
    RAISE EXCEPTION
      'Stall description must not exceed 500 characters.';
  END IF;

  -- Save a pending application
  INSERT INTO public.vendor_applications (
    applicant_id,
    applicant_name,
    applicant_email,
    requested_stall_name,
    stall_description,
    status
  )
  VALUES (
    v_user_id,
    v_name,
    v_email,
    trim(p_stall_name),
    nullif(trim(p_stall_description), ''),
    'pending'
  )
  RETURNING id INTO v_application_id;

  RETURN v_application_id;

EXCEPTION
  WHEN unique_violation THEN
    RAISE EXCEPTION
      'You already have a pending vendor application.';
END;
$function$;

-- Enforce the app's vendor transition order for direct authenticated writes.
CREATE FUNCTION public.guard_vendor_order_status_transition()
RETURNS trigger
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path TO ''
AS $function$
BEGIN
  IF current_user = 'authenticated' AND (
    (OLD.order_status, NEW.order_status) IN (
      ('confirmed', 'preparing'),
      ('preparing', 'ready'),
      ('ready', 'completed')
    )
  ) IS NOT TRUE THEN
    RAISE EXCEPTION 'Invalid vendor order status transition.' USING ERRCODE = '42501';
  END IF;
  RETURN NEW;
END;
$function$;

-- Application triggers and the custom signup trigger on the managed auth.users table.

CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION handle_new_user();

CREATE TRIGGER check_order_account_status_trigger BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION check_order_account_status();

CREATE TRIGGER guard_vendor_order_status_transition
  BEFORE UPDATE OF order_status ON public.orders
  FOR EACH ROW
  WHEN (OLD.order_status IS DISTINCT FROM NEW.order_status)
  EXECUTE FUNCTION public.guard_vendor_order_status_transition();

CREATE TRIGGER on_order_status_change AFTER UPDATE OF order_status ON public.orders FOR EACH ROW WHEN ((old.order_status IS DISTINCT FROM new.order_status)) EXECUTE FUNCTION notify_order_status_change();

CREATE TRIGGER prevent_closed_stall_orders_trigger BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION prevent_closed_stall_orders();

CREATE TRIGGER check_vendor_application_account_status_trigger BEFORE INSERT ON public.vendor_applications FOR EACH ROW EXECUTE FUNCTION check_vendor_application_account_status();

-- Row-level security configuration and policies.

ALTER TABLE "public"."menu_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."notifications" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."order_items" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."orders" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."profiles" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."stalls" ENABLE ROW LEVEL SECURITY;

ALTER TABLE "public"."vendor_applications" ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Browse menu items" ON "public"."menu_items" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);

CREATE POLICY "Read own notifications" ON "public"."notifications" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Update own notifications" ON "public"."notifications" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((user_id = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Customers read own order items" ON "public"."order_items" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND (o.customer_id = ( SELECT auth.uid() AS uid))))));

CREATE POLICY "Customers read own orders" ON "public"."orders" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((customer_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Only active vendors can update orders" ON "public"."orders" AS RESTRICTIVE FOR UPDATE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.role = 'vendor'::text) AND (p.is_suspended = false)))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM profiles p
  WHERE ((p.id = ( SELECT auth.uid() AS uid)) AND (p.role = 'vendor'::text) AND (p.is_suspended = false)))));

CREATE POLICY "Vendors read their stall orders" ON public.orders
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.stalls AS s
    JOIN public.profiles AS p ON p.id = s.vendor_id
    WHERE s.id = orders.stall_id
      AND p.id = (SELECT auth.uid())
      AND p.role = 'vendor'
      AND p.is_suspended IS FALSE
  ));

CREATE POLICY "Vendors read their stall order items" ON public.order_items
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.stalls AS s
    JOIN public.profiles AS p ON p.id = s.vendor_id
    WHERE s.id = order_items.stall_id
      AND p.id = (SELECT auth.uid())
      AND p.role = 'vendor'
      AND p.is_suspended IS FALSE
  ));

CREATE POLICY "Vendors update own stall orders" ON "public"."orders" AS PERMISSIVE FOR UPDATE TO "authenticated"
  USING ((EXISTS ( SELECT 1
   FROM stalls
  WHERE ((stalls.id = orders.stall_id) AND (stalls.vendor_id = ( SELECT auth.uid() AS uid))))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM stalls
  WHERE ((stalls.id = orders.stall_id) AND (stalls.vendor_id = ( SELECT auth.uid() AS uid))))));

CREATE POLICY "Read own profile" ON "public"."profiles" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING ((id = ( SELECT auth.uid() AS uid)));

CREATE POLICY "Browse stalls" ON "public"."stalls" AS PERMISSIVE FOR SELECT TO "authenticated"
  USING (true);

CREATE POLICY "Admins can view vendor applications" ON public.vendor_applications
  FOR SELECT TO authenticated
  USING (EXISTS (
    SELECT 1
    FROM public.profiles AS p
    WHERE p.id = (SELECT auth.uid())
      AND p.role = 'admin'
      AND p.is_suspended IS FALSE
  ));

-- App-object privileges. Managed roles, schema grants and default ACLs stay with Supabase.

-- Reset defaults on each new object before granting the app permissions.

REVOKE ALL PRIVILEGES ON TABLE public."menu_items" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."menu_items" TO service_role;

GRANT SELECT ON TABLE public."menu_items" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."notifications" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."notifications" TO service_role;

GRANT SELECT ON TABLE public."notifications" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."order_items" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."order_items" TO service_role;

GRANT SELECT ON TABLE public."order_items" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."orders" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."orders" TO service_role;

GRANT SELECT ON TABLE public."orders" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."profiles" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."profiles" TO service_role;

GRANT SELECT ON TABLE public."profiles" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."stalls" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."stalls" TO service_role;

GRANT SELECT ON TABLE public."stalls" TO authenticated;

REVOKE ALL PRIVILEGES ON TABLE public."vendor_applications" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON TABLE public."vendor_applications" TO service_role;

GRANT SELECT ON TABLE public."vendor_applications" TO authenticated;

REVOKE ALL PRIVILEGES ON SEQUENCE public."menu_items_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."menu_items_id_seq" TO service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public."notifications_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."notifications_id_seq" TO service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public."order_items_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."order_items_id_seq" TO service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public."orders_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."orders_id_seq" TO service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public."stalls_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."stalls_id_seq" TO service_role;

REVOKE ALL PRIVILEGES ON SEQUENCE public."vendor_applications_id_seq" FROM PUBLIC, anon, authenticated, service_role;

GRANT ALL PRIVILEGES ON SEQUENCE public."vendor_applications_id_seq" TO service_role;

GRANT UPDATE ("is_read") ON TABLE public."notifications" TO authenticated;

GRANT UPDATE ("order_status") ON TABLE public."orders" TO authenticated;

REVOKE EXECUTE ON FUNCTION public."admin_get_system_overview"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."admin_get_system_overview"() TO authenticated;

GRANT EXECUTE ON FUNCTION public."admin_get_system_overview"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."admin_list_stalls"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."admin_list_stalls"() TO authenticated;

GRANT EXECUTE ON FUNCTION public."admin_list_stalls"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."admin_list_users"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."admin_list_users"() TO authenticated;

GRANT EXECUTE ON FUNCTION public."admin_list_users"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."admin_set_stall_status"(p_stall_id bigint, p_is_open boolean) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."admin_set_stall_status"(p_stall_id bigint, p_is_open boolean) TO authenticated;

GRANT EXECUTE ON FUNCTION public."admin_set_stall_status"(p_stall_id bigint, p_is_open boolean) TO service_role;

REVOKE EXECUTE ON FUNCTION public."admin_update_stall_description"(p_stall_id bigint, p_description text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."admin_update_stall_description"(p_stall_id bigint, p_description text) TO authenticated;

GRANT EXECUTE ON FUNCTION public."admin_update_stall_description"(p_stall_id bigint, p_description text) TO service_role;

REVOKE EXECUTE ON FUNCTION public."check_order_account_status"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."check_order_account_status"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."check_vendor_application_account_status"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."check_vendor_application_account_status"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."create_customer_order"(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."create_customer_order"(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text) TO service_role;

REVOKE EXECUTE ON FUNCTION public."create_customer_order"(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text, p_client_request_id uuid) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."create_customer_order"(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text, p_client_request_id uuid) TO authenticated;

GRANT EXECUTE ON FUNCTION public."create_customer_order"(p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text, p_client_request_id uuid) TO service_role;

REVOKE EXECUTE ON FUNCTION public."get_stall_queue_counts"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."get_stall_queue_counts"() TO authenticated;

GRANT EXECUTE ON FUNCTION public."get_stall_queue_counts"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."handle_new_user"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."handle_new_user"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."notify_order_status_change"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."notify_order_status_change"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."prevent_closed_stall_orders"() FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."prevent_closed_stall_orders"() TO service_role;

REVOKE EXECUTE ON FUNCTION public."review_vendor_application"(p_application_id bigint, p_decision text, p_admin_notes text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."review_vendor_application"(p_application_id bigint, p_decision text, p_admin_notes text) TO authenticated;

GRANT EXECUTE ON FUNCTION public."review_vendor_application"(p_application_id bigint, p_decision text, p_admin_notes text) TO service_role;

REVOKE EXECUTE ON FUNCTION public."set_account_suspension"(p_user_id uuid, p_suspend boolean) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."set_account_suspension"(p_user_id uuid, p_suspend boolean) TO authenticated;

GRANT EXECUTE ON FUNCTION public."set_account_suspension"(p_user_id uuid, p_suspend boolean) TO service_role;

REVOKE EXECUTE ON FUNCTION public."submit_vendor_application"(p_stall_name text, p_stall_description text) FROM PUBLIC, anon, authenticated, service_role;

GRANT EXECUTE ON FUNCTION public."submit_vendor_application"(p_stall_name text, p_stall_description text) TO authenticated;

GRANT EXECUTE ON FUNCTION public."submit_vendor_application"(p_stall_name text, p_stall_description text) TO service_role;

REVOKE EXECUTE ON FUNCTION public.guard_vendor_order_status_transition() FROM PUBLIC, anon, authenticated, service_role;

-- Confirm new object ACLs match the reviewed hardened grants before committing.
DO $check_grants$
DECLARE
  mismatches text;
BEGIN
  WITH expected(kind, name, qualifier, acl_text) AS (
    VALUES
    ('relation', 'menu_items', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'notifications', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'order_items', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'orders', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'profiles', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'stalls', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('relation', 'vendor_applications', NULL, '{postgres=arwdDxtm/postgres,service_role=arwdDxtm/postgres,authenticated=r/postgres}'),
    ('sequence', 'menu_items_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('sequence', 'notifications_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('sequence', 'order_items_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('sequence', 'orders_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('sequence', 'stalls_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('sequence', 'vendor_applications_id_seq', NULL, '{postgres=rwU/postgres,service_role=rwU/postgres}'),
    ('column', 'notifications', 'is_read', '{authenticated=w/postgres}'),
    ('column', 'orders', 'order_status', '{authenticated=w/postgres}'),
    ('routine', 'admin_get_system_overview', '', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'admin_list_stalls', '', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'admin_list_users', '', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'admin_set_stall_status', 'p_stall_id bigint, p_is_open boolean', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'admin_update_stall_description', 'p_stall_id bigint, p_description text', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'check_order_account_status', '', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'check_vendor_application_account_status', '', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'create_customer_order', 'p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'create_customer_order', 'p_stall_id bigint, p_items jsonb, p_pickup_name text, p_pickup_time text, p_client_request_id uuid', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('routine', 'get_stall_queue_counts', '', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('routine', 'handle_new_user', '', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'notify_order_status_change', '', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'prevent_closed_stall_orders', '', '{postgres=X/postgres,service_role=X/postgres}'),
    ('routine', 'review_vendor_application', 'p_application_id bigint, p_decision text, p_admin_notes text', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('routine', 'set_account_suspension', 'p_user_id uuid, p_suspend boolean', '{postgres=X/postgres,service_role=X/postgres,authenticated=X/postgres}'),
    ('routine', 'submit_vendor_application', 'p_stall_name text, p_stall_description text', '{postgres=X/postgres,authenticated=X/postgres,service_role=X/postgres}'),
    ('routine', 'guard_vendor_order_status_transition', '', '{postgres=X/postgres}')
  ), actual AS (
    SELECT CASE WHEN c.relkind = 'S' THEN 'sequence' ELSE 'relation' END AS kind,
           c.relname::text AS name, NULL::text AS qualifier,
           coalesce(c.relacl, acldefault(
             CASE WHEN c.relkind = 'S' THEN 's'::"char" ELSE 'r'::"char" END, c.relowner
           )) AS acl
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    WHERE n.nspname = 'public' AND c.relkind IN ('r', 'S')
    UNION ALL
    SELECT 'column', c.relname::text, a.attname::text, a.attacl
    FROM pg_catalog.pg_class AS c
    JOIN pg_catalog.pg_namespace AS n ON n.oid = c.relnamespace
    JOIN pg_catalog.pg_attribute AS a ON a.attrelid = c.oid
    WHERE n.nspname = 'public' AND c.relname IN ('menu_items', 'notifications', 'order_items', 'orders', 'profiles', 'stalls', 'vendor_applications')
      AND a.attnum > 0 AND NOT a.attisdropped AND a.attacl IS NOT NULL
    UNION ALL
    SELECT 'routine', p.proname::text, pg_get_function_identity_arguments(p.oid),
           coalesce(p.proacl, acldefault('f', p.proowner))
    FROM pg_catalog.pg_proc AS p
    JOIN pg_catalog.pg_namespace AS n ON n.oid = p.pronamespace
    WHERE n.nspname = 'public'
  ), compared AS (
    SELECT e.kind, e.name, e.qualifier, e.acl_text::aclitem[] AS expected_acl, a.acl
    FROM expected AS e
    LEFT JOIN actual AS a ON a.kind = e.kind AND a.name = e.name
      AND a.qualifier IS NOT DISTINCT FROM e.qualifier
    UNION ALL
    SELECT a.kind, a.name, a.qualifier, NULL::aclitem[], a.acl
    FROM actual AS a
    WHERE a.kind = 'column' AND NOT EXISTS (
      SELECT 1 FROM expected AS e
      WHERE e.kind = a.kind AND e.name = a.name AND e.qualifier = a.qualifier
    )
  )
  SELECT string_agg(format('%s %s %s', kind, name, coalesce(qualifier, '')), ', ')
    INTO mismatches
  FROM compared
  WHERE acl IS NULL OR expected_acl IS NULL OR NOT (acl @> expected_acl AND expected_acl @> acl);

  IF mismatches IS NOT NULL THEN
    RAISE EXCEPTION 'Staging object grants differ from the reviewed hardened grants: %', mismatches;
  END IF;
END;
$check_grants$;

COMMIT;
