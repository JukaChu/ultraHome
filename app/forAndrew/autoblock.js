// tabs

let ownerTabs = [...document.querySelectorAll('.tabs-owner')];

function controlTabs() {
    if (ownerTabs.length) {
        ownerTabs.forEach((tab) => {
            let tabOpen = [...tab.querySelectorAll('.tab-btn')];
            let singleTab = [...tab.querySelectorAll('.car-variants__tab')];

            tabOpen.forEach((btn, k) => {
                btn.addEventListener('click', () => {
                    if (!btn.classList.contains('active')) {
                        tabOpen.forEach((btn2) => {
                            btn2.classList.remove('active');
                        });
                        singleTab.forEach((btn3) => {
                            btn3.classList.remove('active');
                        });
                        btn.classList.add('active');
                        singleTab[k].classList.add('active');
                    }
                })
            });

        })
    }
}

controlTabs();

// tabs

jQuery(document).ready(function($) {
    $('.car-variants__slider').each(function() {
        const $this = $(this);
        const $slides = $this.find('.car-variants__slides');
        const $btns = $this.find('.sld-btns');

        $slides.slick({
            slidesToShow: 1,
            slidesToScroll: 1,
            arrows: true,
            infinite: true,
            dots: false,
            speed: 600,
            autoplay: false,
            prevArrow: `
                <button type="button" class="slick-arrow slick-prev">
                    <i class="flaticon-arrowhead-thin-outline-to-the-left"></i>
                    <span class="textnav">Previous</span>
                </button>
            `,
            nextArrow: `
                <button type="button" class="slick-arrow slick-next">
                    <span class="textnav">Next</span>
                    <i class="flaticon-arrow-point-to-right"></i>
                </button>
            `,
            appendArrows: $btns
        });
    });
});