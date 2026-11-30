import { useQuery } from "@tanstack/react-query";
import { useParams, Link, useLocation } from "wouter";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Skeleton } from "@/components/ui/skeleton";
import { ArrowDown, ShoppingCart, Check } from "lucide-react";
import { AnimatedSearch } from "@/components/animated-search";
import { CollectionRecommendationRow } from "@/components/collection-recommendations";
import { useCart } from "@/lib/cart-context";
import { useCartCheckout } from "@/hooks/use-cart-checkout";
import { useMobileProductImageSize } from "@/hooks/use-mobile-product-image-size";
import { ProductAddedPanel } from "@/pages/product-added-panel";
import { useState, useEffect, useRef } from "react";
import { useToast } from "@/hooks/use-toast";
import { usePageTitle } from "@/hooks/use-page-title";
import { findGroupForProduct, getProductForFit, getFitLabel, type FitType } from "@/lib/product-grouping";
import { IMAGE_PRESETS, shopifyImageProps, shopifyImageUrl } from "@shared/shopify-image";
import { getShopifyVariantTrackingData, trackEvent } from "@/lib/meta-capi";
import type { Product } from "@shared/schema";
import type { CollectionRecommendations } from "@shared/collection-recommendations";
import { productPath } from "@shared/product-url";
import {
  findRequestedVariant,
  getDefaultVariant,
  getVariantImage,
  updateVariantSearchParams,
} from "@shared/product-variant";

const COLOR_HEX_MAP: Record<string, string> = {
  "red": "#cc0000",
  "black": "#111111",
  "white": "#ffffff",
  "pink": "#ffb6c1",
  "yellow": "#ffd700",
  "kelly": "#4caf50",
  "kelly green": "#4caf50",
  "true royal": "#1a47a0",
  "royal": "#1a47a0",
  "athletic heather": "#b0b0b0",
  "heather": "#b0b0b0",
  "navy": "#001f3f",
  "gold": "#ffd700",
  "orange": "#ff6b35",
  "maroon": "#800000",
  "forest green": "#228b22",
  "charcoal": "#36454f",
  "light blue": "#add8e6",
  "baby blue": "#89cff0",
  "purple": "#800080",
  "dark heather": "#555555",
  "sport grey": "#999999",
  "ash": "#c0c0c0",
  "sand": "#c2b280",
  "natural": "#f5f5dc",
  "olive": "#808000",
  "military green": "#4b5320",
  "carolina blue": "#56a0d3",
  "sapphire": "#0f52ba",
  "berry": "#8e4585",
  "heliconia": "#f77fbe",
  "lime": "#32cd32",
  "irish green": "#009a44",
  "brown": "#654321",
  "chocolate": "#7b3f00",
  "indigo blue": "#3f51b5",
  "slate": "#708090",
  "cornsilk": "#fff8dc",
  "daisy": "#fff44f",
  "turf green": "#3b7a57",
  "ice grey": "#d1d5db",
  "stone blue": "#6f8faf",
  "sunset": "#faa460",
  "antique cherry red": "#cd5c5c",
  "light pink": "#ffb6c1",
  "dark chocolate": "#3c1414",
  "rusty bronze": "#a0522d",
  "midnight navy": "#003366",
  "silver": "#c0c0c0",
};

function getColorHex(colorName: string): string | null {
  const key = colorName.toLowerCase().trim();
  if (COLOR_HEX_MAP[key]) return COLOR_HEX_MAP[key];
  for (const [name, hex] of Object.entries(COLOR_HEX_MAP)) {
    if (key.includes(name) || name.includes(key)) return hex;
  }
  return null;
}

const PDP_HERO_PRELOAD_ATTRIBUTE = "data-pdp-hero-preload";
const PRERENDERED_PRODUCT_DATA_SELECTOR = 'script[data-prerendered-product="true"]';

function readPrerenderedProduct(root: ParentNode, expectedHandle: string | undefined): Product | undefined {
  const serializedProduct = root.querySelector(PRERENDERED_PRODUCT_DATA_SELECTOR)?.textContent;
  if (!serializedProduct) return undefined;

  try {
    const product = JSON.parse(serializedProduct) as Product;
    return product.handle === expectedHandle || String(product.id) === expectedHandle ? product : undefined;
  } catch {
    return undefined;
  }
}

async function fetchPrerenderedProduct(handle: string | undefined): Promise<Product | undefined> {
  if (!handle) return undefined;

  const response = await fetch(`/product/${encodeURIComponent(handle)}`);
  if (!response.ok) return undefined;

  const documentFragment = new DOMParser().parseFromString(await response.text(), "text/html");
  return readPrerenderedProduct(documentFragment, handle);
}

function upsertPdpHeroPreload(imageUrl: string | undefined): HTMLLinkElement | null {
  if (!imageUrl || typeof document === "undefined") return null;

  const imageProps = shopifyImageProps(imageUrl, IMAGE_PRESETS.productDetail);
  let preload = document.head.querySelector<HTMLLinkElement>(
    `link[${PDP_HERO_PRELOAD_ATTRIBUTE}="true"]`,
  );
  const isNewPreload = !preload;
  if (!preload) {
    preload = document.createElement("link");
  }

  preload.href = imageProps.src;
  preload.as = "image";
  preload.setAttribute("fetchpriority", "high");
  preload.setAttribute(PDP_HERO_PRELOAD_ATTRIBUTE, "true");

  if (imageProps.srcSet && imageProps.sizes) {
    preload.setAttribute("imagesrcset", imageProps.srcSet);
    preload.setAttribute("imagesizes", imageProps.sizes);
  } else {
    preload.removeAttribute("imagesrcset");
    preload.removeAttribute("imagesizes");
  }
  preload.rel = "preload";
  if (isNewPreload) document.head.appendChild(preload);

  return preload;
}

function usePdpHeroPreload(imageUrl: string | undefined): void {
  useEffect(() => {
    upsertPdpHeroPreload(imageUrl);
  }, [imageUrl]);
}

export default function ProductDetail() {
  const { handle } = useParams<{ handle: string }>();
  const [, setLocation] = useLocation();
  const { addToCart, isAdding, totalItems } = useCart();
  const { handleCheckout, isCheckingOut } = useCartCheckout();
  const { toast } = useToast();
  const prerenderedProduct = typeof document === "undefined"
    ? undefined
    : readPrerenderedProduct(document, handle);
  const initialParams = typeof window === "undefined" ? null : new URLSearchParams(window.location.search);
  const initialVariant = prerenderedProduct
    ? findRequestedVariant(
        prerenderedProduct,
         initialParams?.get("v") ?? initialParams?.get("variant") ?? null,
        initialParams?.get("color") ?? null,
        initialParams?.get("size") ?? null,
      ) ?? getDefaultVariant(prerenderedProduct)
    : undefined;
  const initialImage = prerenderedProduct
    ? getVariantImage(prerenderedProduct, initialVariant)
    : "";
  const [selectedSize, setSelectedSize] = useState<string>(initialVariant?.size ?? "");
  const [selectedColor, setSelectedColor] = useState<string>(initialVariant?.color ?? "");
  const [sizeConfirmed, setSizeConfirmed] = useState(false);
  const [colorConfirmed, setColorConfirmed] = useState(false);
  const [showOptionErrors, setShowOptionErrors] = useState(false);
  const sizeOptionsRef = useRef<HTMLDivElement>(null);
  const colorOptionsRef = useRef<HTMLDivElement>(null);
  const [addedPanelOpen, setAddedPanelOpen] = useState(false);
  const [addedItem, setAddedItem] = useState<{
    name: string; imageUrl: string; size: string; color: string; price: number;
  } | null>(null);
  const [displayImage, setDisplayImage] = useState<string>(
    initialImage && initialImage !== prerenderedProduct?.imageUrl ? initialImage : "",
  );
  const [imageFading, setImageFading] = useState(false);
  const [justAdded, setJustAdded] = useState(false);
  const [activeFit, setActiveFit] = useState<FitType | null>(null);
  const [fitProductId, setFitProductId] = useState<number | null>(null);
  const [transitioning, setTransitioning] = useState(false);
  const [secondaryProductId, setSecondaryProductId] = useState<number | null>(null);
  const [productSearch, setProductSearch] = useState("");

  useEffect(() => {
    const desktop = window.matchMedia("(min-width: 768px)");
    const closeOnMobile = () => {
      if (!desktop.matches) setAddedPanelOpen(false);
    };
    desktop.addEventListener("change", closeOnMobile);
    return () => desktop.removeEventListener("change", closeOnMobile);
  }, []);

  const { data: product, isLoading } = useQuery<Product>({
    queryKey: ["/api/products", handle],
    initialData: prerenderedProduct,
    staleTime: prerenderedProduct ? Number.POSITIVE_INFINITY : 0,
    queryFn: async () => {
      if (!import.meta.env.DEV) {
        const staticProduct = await fetchPrerenderedProduct(handle);
        if (staticProduct) {
          upsertPdpHeroPreload(staticProduct.imageUrl);
          return staticProduct;
        }
      }
      const headers: Record<string, string> = {
        "X-Requested-With": "XMLHttpRequest",
        "X-App-Token": import.meta.env.VITE_APP_TOKEN || "msd-storefront-v1",
      };
      const res = await fetch(`/api/products/${encodeURIComponent(handle || "")}`, { headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      const found = await res.json() as Product;
      upsertPdpHeroPreload(found.imageUrl);
      return found;
    },
  });

  useEffect(() => {
    setSecondaryProductId(null);
    if (!product?.id) return;

    const loadSecondaryContent = () => setSecondaryProductId(product.id);
    const browserWindow = window as Window & {
      requestIdleCallback?: (callback: () => void, options?: { timeout: number }) => number;
      cancelIdleCallback?: (handle: number) => void;
    };

    let idleHandle: number | undefined;
    const timeoutHandle = window.setTimeout(() => {
      if (browserWindow.requestIdleCallback) {
        idleHandle = browserWindow.requestIdleCallback(loadSecondaryContent, { timeout: 5000 });
      } else {
        loadSecondaryContent();
      }
    }, 3000);
    return () => {
      window.clearTimeout(timeoutHandle);
      if (idleHandle !== undefined) browserWindow.cancelIdleCallback?.(idleHandle);
    };
  }, [product?.id]);

  const secondaryContentEnabled = secondaryProductId === product?.id;

  const { data: collectionRecommendations } = useQuery<CollectionRecommendations>({
    queryKey: ["/api/products", product?.handle, "recommendations"],
    queryFn: async () => {
      if (!import.meta.env.DEV) {
        const staticRes = await fetch(`/data/recommendations/${encodeURIComponent(product!.handle)}.json`);
        if (!staticRes.ok) throw new Error("Could not load collection recommendations");
        return staticRes.json();
      }
      const headers: Record<string, string> = {
        "X-Requested-With": "XMLHttpRequest",
        "X-App-Token": import.meta.env.VITE_APP_TOKEN || "msd-storefront-v1",
      };
      const res = await fetch(`/api/products/${encodeURIComponent(product!.handle)}/recommendations`, { headers });
      if (!res.ok) throw new Error(`${res.status}: ${res.statusText}`);
      return res.json();
    },
    // Recommendations are small, product-specific data and must not wait for
    // the optional image-enrichment idle timer or any customer interaction.
    enabled: !!product?.handle,
  });
  const allProducts = collectionRecommendations?.fitProducts ?? [];

  const activeProductId = product?.id;

  const { data: colorImagesData } = useQuery<{ colorImages: Record<string, string>; cached: boolean }>({
    queryKey: ["/api/products", activeProductId, "color-images"],
    enabled: !!activeProductId && secondaryContentEnabled,
  });

  usePageTitle(product?.name || "Product");

  useEffect(() => {
    if (!product?.id) return;

    const canonicalHref = `https://myshirtsdope.com${productPath(product)}`;
    let canonical = document.querySelector<HTMLLinkElement>('link[rel="canonical"]');
    const previousHref = canonical?.getAttribute("href");
    if (!canonical) {
      canonical = document.createElement("link");
      canonical.rel = "canonical";
      document.head.appendChild(canonical);
    }
    canonical.href = canonicalHref;

    return () => {
      if (!canonical) return;
      if (previousHref) canonical.href = previousHref;
      else canonical.remove();
    };
  }, [product?.handle]);

  useEffect(() => {
    if (isLoading || product) return;

    let robots = document.querySelector<HTMLMetaElement>('meta[name="robots"]');
    const previousContent = robots?.getAttribute("content");
    if (!robots) {
      robots = document.createElement("meta");
      robots.name = "robots";
      document.head.appendChild(robots);
    }
    robots.content = "noindex, nofollow";

    return () => {
      if (!robots) return;
      if (previousContent) robots.content = previousContent;
      else robots.remove();
    };
  }, [isLoading, product]);

  const group = product && allProducts.length > 0 ? findGroupForProduct(allProducts, product.id) : null;
  const hasMutipleFits = group ? group.fits.length > 1 : false;

  const productFit: FitType | null = group && product
    ? group.youth?.id === product.id
      ? "youth"
      : group.toddler?.id === product.id
        ? "toddler"
        : "adult"
    : null;
  const selectedFit = fitProductId === product?.id ? activeFit : null;
  const effectiveFit = selectedFit ?? productFit ?? "adult";
  const activeProduct = (group ? getProductForFit(group, effectiveFit) : product) as Product | undefined;

  const colorImages = colorImagesData?.colorImages || activeProduct?.colorImages || product?.colorImages || {};

  const selectedVariant = activeProduct?.shopifyVariants?.find(
    (variant) =>
      variant.size === selectedSize &&
      variant.color === selectedColor,
  );
  const resolvedVariant = selectedVariant ?? (activeProduct ? getDefaultVariant(activeProduct) : undefined);
  const resolvedSize = selectedSize || resolvedVariant?.size || "";
  const resolvedColor = selectedColor || resolvedVariant?.color || "";
  const resolvedImage = activeProduct ? getVariantImage(activeProduct, resolvedVariant) : "";
  const selectedPrice = resolvedVariant
    ? Number.parseFloat(resolvedVariant.price)
    : activeProduct?.price;
  const { heroRef, controlsRef, introRef } = useMobileProductImageSize(activeProduct?.id);
  const optionsConfirmed = sizeConfirmed && colorConfirmed;
  const cartButtonDisabled = isAdding || justAdded || transitioning ||
    (optionsConfirmed && !selectedVariant?.availableForSale);
  const cartButtonLabel = justAdded ? "ADDED!" :
    optionsConfirmed && !selectedVariant?.availableForSale ? "SOLD OUT" : "ADD TO CART";

  usePdpHeroPreload(displayImage || resolvedImage || activeProduct?.imageUrl);

  useEffect(() => {
    if (!activeProduct) return;
    setSizeConfirmed(false);
    setColorConfirmed(false);
    setShowOptionErrors(false);
    setAddedPanelOpen(false);
    const params = new URLSearchParams(window.location.search);
    const legacyVariantId = params.get("v") ?? params.get("variant");
    const requestedAxes = (["color", "size"] as const).filter((axis) => params.has(axis));
    const hasVariantRequest = Boolean(legacyVariantId) || requestedAxes.length > 0;
    const requestedVariant = findRequestedVariant(
      activeProduct,
      legacyVariantId,
      params.get("color"),
      params.get("size"),
    );
    const initialVariant = requestedVariant ?? getDefaultVariant(activeProduct);
    if (!initialVariant) {
      setSelectedSize(activeProduct.sizes[0] ?? "");
      setSelectedColor(activeProduct.colors[0] ?? "");
      setDisplayImage("");
      return;
    }
    setSelectedSize(initialVariant.size);
    setSelectedColor(initialVariant.color);
    const initialImage = getVariantImage(activeProduct, initialVariant);
    setDisplayImage(initialImage === activeProduct.imageUrl ? "" : initialImage);

    if (!hasVariantRequest) return;
    const normalized = requestedVariant
      ? updateVariantSearchParams(
          activeProduct,
          requestedVariant,
          params,
          legacyVariantId ? undefined : requestedAxes,
        )
      : updateVariantSearchParams(activeProduct, undefined, params);
    const query = normalized.toString();
    const normalizedUrl = `${window.location.pathname}${query ? `?${query}` : ""}`;
    if (normalizedUrl !== `${window.location.pathname}${window.location.search}`) {
      window.history.replaceState(null, "", normalizedUrl);
    }
  }, [activeProduct?.id]);

  useEffect(() => {
    if (!activeProduct) return;
    const params = new URLSearchParams(window.location.search);
    const trackingVariant = findRequestedVariant(
      activeProduct,
      params.get("v") ?? params.get("variant"),
      params.get("color"),
      params.get("size"),
    ) ?? getDefaultVariant(activeProduct);
    if (!trackingVariant) return;
    const trackingData = getShopifyVariantTrackingData(
      trackingVariant.variantId,
      trackingVariant.price,
    );
    if (!trackingData) return;
    trackEvent("ViewContent", {
      content_ids: [trackingData.contentId],
      content_name: activeProduct.name,
      content_type: "product",
      value: trackingData.value,
      currency: "USD",
    });
  }, [activeProduct?.id]);

  useEffect(() => {
    setActiveFit(null);
    setFitProductId(null);
  }, [handle]);

  const selectVariant = (variant: NonNullable<Product["shopifyVariants"]>[number], axis: "size" | "color") => {
    if (!activeProduct) return;
    if (axis === "size") {
      setSizeConfirmed(true);
      if (variant.color !== selectedColor) setColorConfirmed(false);
    } else {
      setColorConfirmed(true);
      if (variant.size !== selectedSize) setSizeConfirmed(false);
    }
    setSelectedSize(variant.size);
    setSelectedColor(variant.color);
    const image = getVariantImage(activeProduct, variant);
    setDisplayImage(image === activeProduct.imageUrl ? "" : image);
    const params = updateVariantSearchParams(
      activeProduct,
      variant,
      new URLSearchParams(window.location.search),
    );
    const query = params.toString();
    window.history.replaceState(null, "", `${window.location.pathname}${query ? `?${query}` : ""}`);
  };

  const handleColorSelect = (color: string) => {
    const matchingVariant = activeProduct?.shopifyVariants?.find(
      (variant) => variant.color === color && variant.size === selectedSize,
    ) ?? activeProduct?.shopifyVariants?.find((variant) => variant.color === color);
    if (matchingVariant) {
      setImageFading(true);
      selectVariant(matchingVariant, "color");
      setTimeout(() => {
        setImageFading(false);
      }, 150);
    } else {
      setColorConfirmed(true);
      setSelectedColor(color);
      const colorImg = colorImages[color];
      setImageFading(true);
      setTimeout(() => {
        setDisplayImage(colorImg && colorImg !== activeProduct?.imageUrl ? colorImg : "");
        setImageFading(false);
      }, 150);
    }
  };

  const handleFitChange = (newFit: FitType) => {
    if (newFit === effectiveFit) return;
    setTransitioning(true);
    setTimeout(() => {
      setActiveFit(newFit);
      setFitProductId(product?.id ?? null);
      setTransitioning(false);
    }, 150);
  };

  const handleAddToCart = () => {
    if (!activeProduct || isAdding || justAdded || transitioning) return;
    if (!optionsConfirmed || !selectedSize || !selectedColor) {
      setShowOptionErrors(true);
      const target = !sizeConfirmed ? sizeOptionsRef.current : colorOptionsRef.current;
      target?.scrollIntoView({
        behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth",
        block: "center",
      });
      target?.querySelector<HTMLButtonElement>("button")?.focus({ preventScroll: true });
      return;
    }
    if (!selectedVariant?.availableForSale) {
      toast({
        title: "SOLD OUT",
        description: "This option is currently unavailable.",
        variant: "destructive",
      });
      return;
    }
    addToCart(activeProduct, selectedSize, selectedColor);
    setJustAdded(true);
    setAddedItem({
      name: activeProduct.name,
      imageUrl: getVariantImage(activeProduct, selectedVariant) || activeProduct.imageUrl,
      size: selectedSize,
      color: selectedColor,
      price: Number.parseFloat(selectedVariant.price),
    });
    if (window.matchMedia("(min-width: 768px)").matches) {
      setAddedPanelOpen(true);
    } else {
      toast({
        title: "ITEM ADDED",
        description: `${activeProduct.name} has been added to your cart.`,
      });
    }
    setTimeout(() => setJustAdded(false), 2000);
    const trackingData = getShopifyVariantTrackingData(
      selectedVariant.variantId,
      selectedVariant.price,
    );
    if (trackingData) {
      trackEvent("AddToCart", {
        content_name: activeProduct.name,
        content_ids: [trackingData.contentId],
        content_type: "product",
        value: trackingData.value,
        currency: "USD",
      });
    }
  };

  if (isLoading) {
    return (
      <div className="max-w-[1400px] mx-auto px-6 sm:px-8 py-10">
        <div className="flex flex-col md:flex-row items-start gap-6 md:gap-10">
          <Skeleton className="w-full md:max-w-[320px] aspect-square rounded-md" data-testid="product-hero-skeleton" />
          <div className="flex-1 space-y-4">
            <Skeleton className="h-6 w-3/4" />
            <Skeleton className="h-5 w-1/4" />
            <Skeleton className="h-16 w-full" />
            <Skeleton className="h-10 w-full" />
          </div>
        </div>
      </div>
    );
  }

  if (!product || !activeProduct) {
    return (
      <div className="min-h-screen flex items-center justify-center">
        <div className="text-center">
          <p className="font-pixel text-sm text-neon-blue mb-4">ITEM NOT FOUND</p>
          <Link href="/shop">
            <Button variant="outline" className="font-pixel text-[10px]">
              BACK TO SHOP
            </Button>
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen">
      <div className="retro-divider" />
      <div className="max-w-[1400px] mx-auto px-6 sm:px-8 py-10">
        <div ref={controlsRef} className="mb-6 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="relative w-full sm:w-auto">
            <span aria-hidden="true" className="pointer-events-none absolute -top-5 left-1 inline-flex items-center gap-1 whitespace-nowrap font-display text-xs text-foreground">
              Click here <ArrowDown className="h-3 w-3" />
            </span>
          <Link href="/shop" data-testid="link-back-shop" className="w-full sm:w-auto">
            <Button className="w-full sm:w-auto whitespace-normal font-pixel text-[8px] sm:text-[10px] leading-relaxed px-3 py-3 min-h-[44px] gap-2 rounded-md border border-[#1877F2] bg-[#1877F2] text-white no-default-hover-elevate no-default-active-elevate hover:shadow-[0_0_20px_#1877F299] active:scale-[0.97] transition-all focus-visible:ring-2 focus-visible:ring-[#1877F2] focus-visible:ring-offset-2 focus-visible:ring-offset-background">
              SEARCH MORE OF YOUR FAVORITES
            </Button>
          </Link>
          </div>
          <AnimatedSearch
            value={productSearch}
            onChange={setProductSearch}
            onSubmit={(query) => setLocation(`/shop?q=${encodeURIComponent(query)}`)}
            className="w-full sm:max-w-xs"
            inputClassName="h-10"
            testId="input-product-search"
            helperLabel="Type here"
          />
        </div>

        <div className="flex flex-col md:flex-row items-start gap-6 md:gap-10">
          <div ref={heroRef} className="w-[min(90%,var(--mobile-product-image-size,90%))] mx-auto md:mx-0 md:w-full md:max-w-[320px] flex-shrink-0">
            <div className="relative aspect-square bg-card border border-card-border rounded-md overflow-hidden" data-testid="product-hero-image-container">
              <img
                {...shopifyImageProps(displayImage || resolvedImage || activeProduct.imageUrl, IMAGE_PRESETS.productDetail)}
                alt={activeProduct.name}
                width={640}
                height={640}
                className={`w-full h-full object-contain transition-opacity duration-150 ${imageFading ? "opacity-0" : "opacity-100"}`}
                loading="eager"
                {...({ fetchpriority: "high" } as Record<string, string>)}
              />
              {activeProduct.isNewDrop && (
                <div className="absolute top-3 left-3">
                  <Badge className="font-pixel text-[7px] bg-neon-green text-black border-transparent no-default-hover-elevate">
                    NEW DROP
                  </Badge>
                </div>
              )}
              <div className="scanline-overlay opacity-30" />
            </div>
          </div>

          <div className="flex-1 flex flex-col gap-5">
            <div ref={introRef}>
              {activeProduct.badge && (
                <span className="font-display text-xs text-neon-orange mb-1.5 block">{activeProduct.badge}</span>
              )}
              <h1 className="font-display text-2xl sm:text-3xl text-foreground mb-1.5" data-testid="text-product-name">
                {activeProduct.name}
              </h1>
              <p
                className="font-display text-[11px] sm:text-xs leading-tight flex items-center gap-1 mb-3 whitespace-nowrap"
                data-testid="text-etsy-social-proof"
              >
                <span aria-hidden="true" className="text-neon-yellow">★★★★★</span>
                <span className="text-foreground">· 2,500+ sold on Etsy</span>
              </p>
              <div className="min-h-[44px] flex items-center flex-nowrap gap-5" data-testid="product-price-container">
                <p className="font-pixel text-sm text-neon-yellow neon-text-yellow" data-testid="text-product-price">
                  ${(Number.isFinite(selectedPrice) ? selectedPrice : activeProduct.price)!.toFixed(2)}
                </p>
                <Button
                  onClick={handleAddToCart}
                  disabled={cartButtonDisabled}
                  data-testid="button-add-to-cart-mobile"
                  className={`md:hidden shrink-0 whitespace-nowrap font-pixel text-[9px] px-3 min-h-[44px] gap-2 no-default-hover-elevate no-default-active-elevate transition-all active:scale-[0.97] ${
                    justAdded
                      ? "bg-neon-green border-neon-green text-black"
                      : "bg-neon-blue border-neon-blue text-white hover:shadow-[0_0_20px_hsl(200_100%_55%/0.6)]"
                  }`}
                >
                  {justAdded ? <Check className="w-4 h-4" /> : <ShoppingCart className="w-4 h-4" />}
                  {cartButtonLabel}
                </Button>
              </div>
              <p className="md:hidden mt-2 text-[10px] leading-relaxed text-muted-foreground" data-testid="text-product-shipping-mobile">
                🕹️ Handmade · Ships in 7 days · $8.79 shipping
              </p>
            </div>

            {hasMutipleFits && group && (
              <div>
                <label className="font-pixel text-[8px] text-muted-foreground block mb-2">SELECT FIT</label>
                <div className="flex flex-wrap gap-2">
                  {group.fits.map((fit) => (
                    <button
                      key={fit}
                      onClick={() => handleFitChange(fit)}
                      data-testid={`button-fit-${fit}`}
                      className={`font-display text-xs px-3 py-1.5 min-h-[44px] rounded-md border transition-all ${
                        effectiveFit === fit
                          ? "bg-neon-green/20 border-neon-green text-neon-green"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {getFitLabel(fit)}
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className={`transition-opacity duration-150 ${transitioning ? "opacity-0" : "opacity-100"}`}>
              <div ref={sizeOptionsRef} className="scroll-mt-24" role="group" aria-label="Select size" aria-describedby={showOptionErrors && !sizeConfirmed ? "size-selection-error" : undefined}>
                <label className="font-pixel text-[8px] text-muted-foreground block mb-2">SELECT SIZE</label>
                {showOptionErrors && !sizeConfirmed && (
                  <p id="size-selection-error" role="alert" className="text-sm text-neon-yellow mb-2">Choose your size to continue.</p>
                )}
                <div className="min-h-[44px] flex flex-wrap gap-1.5">
                  {activeProduct.sizes.map((size) => (
                    <button
                      key={size}
                      onClick={() => {
                        const matchingVariant = activeProduct.shopifyVariants?.find(
                          (variant) => variant.size === size && variant.color === resolvedColor,
                        ) ?? activeProduct.shopifyVariants?.find((variant) => variant.size === size);
                        if (matchingVariant) selectVariant(matchingVariant, "size");
                        else {
                          setSelectedSize(size);
                          setSizeConfirmed(true);
                        }
                      }}
                      data-testid={`button-size-${size}`}
                      aria-pressed={sizeConfirmed && resolvedSize === size}
                      aria-label={`Size ${size}`}
                      className={`font-display text-xs px-3 py-1.5 min-h-[44px] rounded-md border transition-all ${
                          sizeConfirmed && resolvedSize === size
                          ? "bg-neon-blue/20 border-neon-blue text-neon-blue"
                          : "border-border text-muted-foreground"
                      }`}
                    >
                      {size}
                    </button>
                  ))}
                </div>
              </div>

              <div ref={colorOptionsRef} className="mt-4 scroll-mt-24" role="group" aria-label="Select color" aria-describedby={showOptionErrors && !colorConfirmed ? "color-selection-error" : undefined}>
                <label className="font-pixel text-[8px] text-muted-foreground block mb-2">SELECT COLOR</label>
                {showOptionErrors && !colorConfirmed && (
                  <p id="color-selection-error" role="alert" className="text-sm text-neon-yellow mb-2">Choose your color to continue.</p>
                )}
                <div className="min-h-[44px] flex flex-wrap gap-1.5">
                  {activeProduct.colors.map((color) => {
                    const hex = getColorHex(color);
                    const previewImg = colorImages[color];
                    return (
                      <button
                        key={color}
                        onClick={() => handleColorSelect(color)}
                        data-testid={`button-color-${color}`}
                        aria-pressed={colorConfirmed && resolvedColor === color}
                        aria-label={`Color ${color}`}
                        className={`font-display text-xs px-3 py-1.5 min-h-[44px] rounded-md border transition-all flex items-center gap-1.5 ${
                          colorConfirmed && resolvedColor === color
                            ? "bg-neon-yellow/20 border-neon-yellow text-neon-yellow shadow-[0_0_8px_hsl(52_100%_50%/0.3)]"
                            : "border-border text-muted-foreground"
                        }`}
                      >
                        {previewImg ? (
                          <span
                            className="inline-block w-4 h-4 rounded-full flex-shrink-0 border border-white/20 bg-cover bg-center"
                            style={{ backgroundImage: `url(${shopifyImageUrl(previewImg, 64)})` }}
                          />
                        ) : hex ? (
                          <span
                            className="inline-block w-3 h-3 rounded-full flex-shrink-0 border border-white/20"
                            style={{ backgroundColor: hex }}
                          />
                        ) : null}
                        {color}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            <div className="retro-divider my-1" />

            <Button
              onClick={handleAddToCart}
              disabled={cartButtonDisabled}
              data-testid="button-add-to-cart"
              className={`font-pixel text-[10px] py-5 min-h-[44px] gap-3 no-default-hover-elevate no-default-active-elevate transition-all active:scale-[0.97] ${
                justAdded
                  ? "bg-neon-green border-neon-green text-black"
                  : "bg-neon-blue border-neon-blue text-white hover:shadow-[0_0_20px_hsl(200_100%_55%/0.6)]"
              }`}
            >
              {justAdded ? <Check className="w-4 h-4" /> : <ShoppingCart className="w-4 h-4" />}
              {cartButtonLabel}
            </Button>

            <div className="text-center text-xs leading-relaxed text-muted-foreground" data-testid="text-product-shipping">
              <p className="font-display text-sm">🕹️ Handmade</p>
              <p>Ships within 7 days · $8.79 flat shipping</p>
            </div>

            <div className="hidden md:block">
              <details className="border border-card-border rounded-md overflow-hidden" data-testid="details-product-description-desktop">
                <summary className="font-pixel text-[9px] text-neon-blue px-4 py-3 cursor-pointer select-none">
                  DETAILS
                </summary>
                <p className="text-sm text-muted-foreground leading-relaxed px-4 pb-4" data-testid="text-product-description">
                  {activeProduct.description}
                </p>
              </details>
            </div>

            <details className="md:hidden border border-card-border rounded-md overflow-hidden" data-testid="details-product-description">
              <summary className="font-pixel text-[9px] text-neon-blue px-4 py-3 cursor-pointer select-none">
                DETAILS
              </summary>
              <p className="text-sm text-muted-foreground leading-relaxed px-4 pb-4" data-testid="text-product-description-mobile">
                {activeProduct.description}
              </p>
            </details>
          </div>
        </div>

        <CollectionRecommendationRow data={collectionRecommendations} />
      </div>
      <ProductAddedPanel
        open={addedPanelOpen}
        onOpenChange={setAddedPanelOpen}
        item={addedItem}
        totalItems={totalItems}
        onCheckout={handleCheckout}
        isCheckingOut={isCheckingOut}
      />
    </div>
  );
}
